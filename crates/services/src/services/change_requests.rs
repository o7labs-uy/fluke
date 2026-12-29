//! Changes the user asks for on an issue whose PR is already open ("Pedir
//! cambios", design/mockups/fluke-v2/pedir-cambios.html).
//!
//! Each request goes to the agent that developed the issue, in the same
//! session, branch and PR. While the round is `held` no gate or review runs
//! (`dispatch_review_task` and `after_gate` check it), so the user can ask
//! for as many changes as they want; "Listo, revisar" releases the round and
//! the PR monitor resumes the gates and the review on the new head.

use std::{path::PathBuf, sync::Arc};

use db::{
    DBService,
    models::{
        change_request::{ChangeRequest, REVIEW_APPROVED, REVIEW_HELD, REVIEW_RELEASED},
        execution_process::ExecutionProcess,
        plan::{self, Plan},
        review_round::{self, ReviewRound},
        worker::Worker,
        worker_task::{self, WorkerTask},
        workspace::Workspace,
        workspace_repo::WorkspaceRepo,
    },
};
use git::GitCli;
use sqlx::SqlitePool;
use tokio::sync::{Mutex, RwLock};
use tracing::{info, warn};
use uuid::Uuid;

use crate::services::{config::Config, container::ContainerService, worker_orchestrator};

/// One start at a time: the end of a run, the route and the PR monitor can
/// all try to hand the same queued requests to the agent.
static STARTING: Mutex<()> = Mutex::const_new(());

/// Workspace and number of the open PR of an issue that can still take
/// changes: its task waits for review or is approved, and the workspace of
/// the agent is alive.
pub async fn open_pr_of_issue(
    pool: &SqlitePool,
    repo_id: Uuid,
    issue_number: i64,
) -> Result<Option<(Uuid, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT t.workspace_id, p.pr_number
           FROM worker_tasks t
           JOIN pull_requests p ON p.workspace_id = t.workspace_id
           JOIN workspaces ws ON ws.id = t.workspace_id
          WHERE t.repo_id = ?1 AND t.issue_number = ?2 AND p.pr_status = 'open'
            AND t.status IN ('in_review', 'approved')
            AND ws.archived = 0 AND ws.worktree_deleted = 0
          ORDER BY p.created_at DESC LIMIT 1",
    )
    .bind(repo_id)
    .bind(issue_number)
    .fetch_optional(pool)
    .await
}

fn prompt(items: &[String]) -> String {
    let list: Vec<String> = items
        .iter()
        .enumerate()
        .map(|(i, item)| format!("{}. {item}", i + 1))
        .collect();
    format!(
        "El usuario miró el resultado y pide estos cambios:\n\n{}\n\n\
         Hacelos en esta misma rama y commiteá. Hacé solo lo que se pide. No hagas push ni \
         abras otro PR: el sistema sube tus commits al PR. Si alguno no se puede hacer, decilo \
         en tu mensaje final con el motivo.",
        list.join("\n")
    )
}

/// Record the changes and send them to the agent, or leave them queued if
/// it is busy. Whatever gate or review was running is cancelled: it was
/// looking at code that is about to change. `false` when the agent's session
/// cannot be resumed; nothing is left recorded then.
pub async fn request(
    config: &Arc<RwLock<Config>>,
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    repo_id: Uuid,
    (workspace_id, pr_number): (Uuid, i64),
    items: &[String],
) -> Result<bool, sqlx::Error> {
    let pool = &db.pool;
    ChangeRequest::create(pool, workspace_id, items).await?;
    if !start_queued(db, container, workspace_id).await? && !busy(pool, workspace_id).await? {
        ChangeRequest::delete_queued(pool, workspace_id).await?;
        return Ok(false);
    }
    cancel_reviews(config, db, container, repo_id, pr_number).await?;
    Ok(true)
}

/// Whether the agent of the workspace is working, or waits for a slot.
async fn busy(pool: &SqlitePool, workspace_id: Uuid) -> Result<bool, sqlx::Error> {
    Ok(
        ExecutionProcess::has_running_non_dev_server_processes_for_workspace(pool, workspace_id)
            .await?
            || ChangeRequest::list(pool, workspace_id)
                .await?
                .iter()
                .any(|r| r.live && r.process_status.as_deref() == Some("queued")),
    )
}

/// Send every queued request of the workspace to its agent in one message,
/// if it is free. `true` when a run started.
pub async fn start_queued(
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    workspace_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let pool = &db.pool;
    // A run the app did not see end (it was closed): its commits still count.
    if ChangeRequest::list(pool, workspace_id)
        .await?
        .iter()
        .any(|r| r.unfinished() && !r.live)
    {
        finish(db, container, workspace_id, true).await?;
    }
    let _guard = STARTING.lock().await;
    let rows = ChangeRequest::list(pool, workspace_id).await?;
    let queued: Vec<&ChangeRequest> = rows.iter().filter(|r| r.queued()).collect();
    let Some(round) = queued.first().map(|r| r.round) else {
        return Ok(false);
    };
    if busy(pool, workspace_id).await? {
        return Ok(false);
    }
    let Some(workspace) = Workspace::find_by_id(pool, workspace_id).await? else {
        return Ok(false);
    };
    if workspace.archived || workspace.worktree_deleted {
        return Ok(false);
    }
    if let Err(e) = container.ensure_container_exists(&workspace).await {
        warn!(workspace_id = %workspace_id, "Changes not started, no worktree: {e}");
        return Ok(false);
    }
    // Talking to the agent takes its plan off hold, like a follow-up typed
    // by the user.
    Plan::set_status(pool, workspace_id, plan::STATUS_RUNNING).await?;

    let base = match rows
        .iter()
        .find(|r| r.round == round && r.base_sha.is_some())
        .and_then(|r| r.base_sha.clone())
    {
        Some(base) => Some(base),
        None => match worktree(pool, workspace_id).await? {
            Some(path) => container.git().get_head_info(&path).ok().map(|h| h.oid),
            None => None,
        },
    };
    let items: Vec<String> = queued.iter().flat_map(|r| r.items()).collect();
    let Some(process_id) =
        worker_orchestrator::start_agent_follow_up(db, container, &workspace, &prompt(&items))
            .await?
    else {
        return Ok(false);
    };
    let ids: Vec<Uuid> = queued.iter().map(|r| r.id).collect();
    ChangeRequest::set_started(pool, &ids, process_id, base.as_deref()).await?;
    info!(workspace_id = %workspace_id, round, items = items.len(), "Changes asked by the user sent to the agent");
    Ok(true)
}

async fn worktree(pool: &SqlitePool, workspace_id: Uuid) -> Result<Option<PathBuf>, sqlx::Error> {
    let Some(root) = Workspace::find_by_id(pool, workspace_id)
        .await?
        .and_then(|w| w.container_ref)
    else {
        return Ok(None);
    };
    Ok(WorkspaceRepo::find_repos_for_workspace(pool, workspace_id)
        .await?
        .into_iter()
        .next()
        .map(|repo| PathBuf::from(root).join(repo.name)))
}

/// Commits of the round on the branch, without the ones a merge of the base
/// branch brings in.
async fn count_commits(
    pool: &SqlitePool,
    workspace_id: Uuid,
    base: Option<&str>,
) -> Result<i64, sqlx::Error> {
    let (Some(base), Some(path)) = (base, worktree(pool, workspace_id).await?) else {
        return Ok(0);
    };
    let range = format!("{base}..HEAD");
    Ok(GitCli::new()
        .git(&path, ["rev-list", "--count", "--first-parent", &range])
        .ok()
        .and_then(|n| n.trim().parse().ok())
        // Something is there that we could not count: it needs a review.
        .unwrap_or(1))
}

/// The agent's run on the workspace ended (its commits are pushed if it
/// succeeded): close its requests and go on with the queued ones.
pub(crate) async fn on_run_finished(
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    workspace_id: Uuid,
    succeeded: bool,
) -> Result<(), sqlx::Error> {
    finish(db, container, workspace_id, !succeeded).await?;
    start_queued(db, container, workspace_id).await?;
    Ok(())
}

async fn finish(
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    workspace_id: Uuid,
    push: bool,
) -> Result<(), sqlx::Error> {
    let pool = &db.pool;
    let rows = ChangeRequest::list(pool, workspace_id).await?;
    if let Some(row) = rows.iter().find(|r| r.unfinished()) {
        // A run that failed or was stopped may leave commits behind: they
        // count for the review, so they have to be on the PR.
        if push
            && let Some(task) = WorkerTask::find_by_workspace(pool, workspace_id).await?
            && let Some(worker) = Worker::find_by_id(pool, task.worker_id).await?
        {
            worker_orchestrator::push_follow_up_commits(
                db,
                container,
                workspace_id,
                &worker,
                &task,
                None,
            )
            .await;
        }
        let commits = count_commits(pool, workspace_id, row.base_sha.as_deref()).await?;
        ChangeRequest::set_finished(pool, workspace_id, commits).await?;
    }
    // Nothing changed: there is nothing to send to review, the PR goes on
    // from where it was.
    if ChangeRequest::list(pool, workspace_id)
        .await?
        .iter()
        .all(|r| !r.queued() && (r.review_state != REVIEW_HELD || r.commits == 0))
    {
        ChangeRequest::release(pool, workspace_id).await?;
    }
    Ok(())
}

/// The user stops the agent. What it committed stays on the PR.
pub async fn stop(
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    workspace_id: Uuid,
) -> Result<(), sqlx::Error> {
    // Before the kill, so the end of the run does not start them.
    ChangeRequest::drop_queued(&db.pool, workspace_id).await?;
    if let Some(workspace) = Workspace::find_by_id(&db.pool, workspace_id).await? {
        container.try_stop(&workspace, false).await;
    }
    finish(db, container, workspace_id, true).await
}

/// "Listo, revisar": the task goes back to review and the PR monitor runs
/// the gates and the review. `false` while the agent is still working.
pub async fn release(pool: &SqlitePool, workspace_id: Uuid) -> Result<bool, sqlx::Error> {
    if ChangeRequest::list(pool, workspace_id)
        .await?
        .iter()
        .any(|r| r.live || r.queued())
    {
        return Ok(false);
    }
    ChangeRequest::release(pool, workspace_id).await?;
    if let Some(task) = WorkerTask::find_by_workspace(pool, workspace_id).await? {
        WorkerTask::set_review_result(pool, task.id, None).await?;
        if task.status == worker_task::STATUS_APPROVED {
            WorkerTask::set_status(pool, task.id, worker_task::STATUS_IN_REVIEW).await?;
        }
    }
    Ok(true)
}

/// Whether merging the PR now would include changes nobody reviewed.
pub async fn has_unreviewed(pool: &SqlitePool, workspace_id: Uuid) -> Result<bool, sqlx::Error> {
    Ok(ChangeRequest::list(pool, workspace_id)
        .await?
        .iter()
        .any(|r| r.review_state != REVIEW_APPROVED && (r.commits > 0 || r.unfinished())))
}

/// Whether the agent is working on changes of the user, or about to.
pub async fn in_progress(pool: &SqlitePool, workspace_id: Uuid) -> Result<bool, sqlx::Error> {
    Ok(ChangeRequest::list(pool, workspace_id)
        .await?
        .iter()
        .any(|r| r.live || r.queued()))
}

/// Drop the gates and reviews of a PR that have not finished.
async fn cancel_reviews(
    config: &Arc<RwLock<Config>>,
    db: &DBService,
    container: &(impl ContainerService + Send + Sync),
    repo_id: Uuid,
    pr_number: i64,
) -> Result<(), sqlx::Error> {
    let pool = &db.pool;
    let tasks: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT t.id, t.workspace_id
           FROM worker_tasks t JOIN workers w ON w.id = t.worker_id
          WHERE t.repo_id = ?1 AND t.issue_number = ?2
            AND t.status IN ('queued', 'in_progress', 'waiting_user')
            AND (w.role = 'reviewer' OR {})",
        worker_task::PR_GATE_KINDS_SQL
    )))
    .bind(repo_id)
    .bind(pr_number)
    .fetch_all(pool)
    .await?;
    if tasks.is_empty() {
        return Ok(());
    }
    for (task_id, workspace_id) in tasks {
        if let Some(ws) = workspace_id {
            if let Some(workspace) = Workspace::find_by_id(pool, ws).await? {
                container.try_stop(&workspace, false).await;
            }
            worker_orchestrator::archive_and_detach(db, container, ws).await;
        }
        if let Some(round) = ReviewRound::find_by_task_id(pool, task_id).await? {
            ReviewRound::set_status(pool, round.id, review_round::STATUS_SUPERSEDED).await?;
        }
        WorkerTask::delete(pool, task_id).await?;
    }
    info!(
        pr_number,
        "Review cancelled: the user asked for more changes"
    );
    worker_orchestrator::kickstart_stuck_worker_queues(config, db, container).await
}

/// What a gate or the reviewer has to know about the round the user sent:
/// what they asked for and, when the PR was approved before it, that only
/// the new commits are left to review.
pub(crate) async fn scope_note(
    pool: &SqlitePool,
    repo_id: Uuid,
    pr_number: i64,
    head_sha: &str,
) -> Result<Option<String>, sqlx::Error> {
    let workspace: Option<Uuid> = sqlx::query_scalar(
        "SELECT workspace_id FROM pull_requests
          WHERE repo_id = ?1 AND pr_number = ?2 AND workspace_id IS NOT NULL",
    )
    .bind(repo_id)
    .bind(pr_number)
    .fetch_optional(pool)
    .await?;
    let Some(workspace) = workspace else {
        return Ok(None);
    };
    let rows: Vec<ChangeRequest> = ChangeRequest::list(pool, workspace)
        .await?
        .into_iter()
        .filter(|r| r.review_state == REVIEW_RELEASED && r.commits > 0)
        .collect();
    if rows.is_empty() {
        return Ok(None);
    }
    let items: Vec<String> = rows
        .iter()
        .flat_map(|r| r.items())
        .map(|i| format!("- {i}"))
        .collect();
    let mut note = format!(
        "El usuario pidió estos cambios sobre el PR; son parte de su alcance:\n\n{}",
        items.join("\n")
    );
    let approved = ReviewRound::latest_submitted_review(pool, repo_id, pr_number)
        .await?
        .is_some_and(|r| r.verdict.as_deref() == Some(review_round::VERDICT_APPROVE));
    if approved && let Some(base) = rows.iter().find_map(|r| r.base_sha.as_deref()) {
        note.push_str(&format!(
            "\n\nEl PR ya estaba aprobado antes de esos cambios. Revisá solo lo nuevo: \
             `git diff {base} {head_sha}`. No vuelvas a revisar el resto del PR."
        ));
    }
    Ok(Some(note))
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;

    #[tokio::test]
    async fn the_review_after_an_approval_looks_only_at_the_changes() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("../db/migrations").run(&pool).await.unwrap();
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&pool)
            .await
            .unwrap();
        let (ws, repo) = (Uuid::new_v4(), Uuid::new_v4());
        sqlx::query(
            "INSERT INTO pull_requests
                 (id, workspace_id, repo_id, pr_url, pr_number, pr_status, target_branch_name)
             VALUES ('p', ?1, ?2, 'u', 7, 'open', 'main')",
        )
        .bind(ws)
        .bind(repo)
        .execute(&pool)
        .await
        .unwrap();
        ChangeRequest::create(&pool, ws, &["el botón a la derecha".to_string()])
            .await
            .unwrap();
        let id = ChangeRequest::list(&pool, ws).await.unwrap()[0].id;
        ChangeRequest::set_started(&pool, &[id], Uuid::new_v4(), Some("base1"))
            .await
            .unwrap();
        // The app was closed before the run was accounted for: not mergeable
        // without a warning.
        assert!(has_unreviewed(&pool, ws).await.unwrap());
        ChangeRequest::set_finished(&pool, ws, 2).await.unwrap();

        let note = || scope_note(&pool, repo, 7, "head2");
        assert_eq!(note().await.unwrap(), None, "still held by the user");
        assert!(release(&pool, ws).await.unwrap());
        let full = note().await.unwrap().unwrap();
        assert!(full.contains("el botón a la derecha"));
        assert!(!full.contains("git diff"), "never approved: whole PR");

        sqlx::query(
            "INSERT INTO review_rounds (id, repo_id, pr_number, kind, head_sha, status, verdict)
             VALUES (?1, ?2, 7, 'review', 'base1', 'submitted', 'approve')",
        )
        .bind(Uuid::new_v4())
        .bind(repo)
        .execute(&pool)
        .await
        .unwrap();
        let scoped = note().await.unwrap().unwrap();
        assert!(scoped.contains("git diff base1 head2"));

        ChangeRequest::mark_approved(&pool, repo, 7, "head2")
            .await
            .unwrap();
        assert_eq!(note().await.unwrap(), None);
        assert!(!has_unreviewed(&pool, ws).await.unwrap());
    }
}
