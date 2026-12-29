use sqlx::{FromRow, SqlitePool};
use uuid::Uuid;

pub const REVIEW_HELD: &str = "held";
pub const REVIEW_RELEASED: &str = "released";
pub const REVIEW_APPROVED: &str = "approved";

/// Workspaces of a PR, for the queries of the review loop (`?1` repo, `?2`
/// PR number).
const OF_PR: &str = "workspace_id IN (SELECT workspace_id FROM pull_requests
                      WHERE repo_id = ?1 AND pr_number = ?2 AND workspace_id IS NOT NULL)";

/// Changes the user asked for on an issue whose PR is open: one message to
/// the agent. Rows not yet approved belong to the same round.
#[derive(Debug, Clone, FromRow)]
pub struct ChangeRequest {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub round: i64,
    /// JSON array of strings.
    pub items: String,
    pub process_id: Option<Uuid>,
    pub base_sha: Option<String>,
    pub commits: i64,
    pub review_state: String,
    pub created_at: String,
    pub finished_at: Option<String>,
    pub released_at: Option<String>,
    /// Status of the agent run, `None` while queued.
    pub process_status: Option<String>,
    /// The run (or its push to the PR) has not ended yet.
    pub live: bool,
}

impl ChangeRequest {
    pub fn items(&self) -> Vec<String> {
        serde_json::from_str(&self.items).unwrap_or_default()
    }

    /// Not sent to the agent yet.
    pub fn queued(&self) -> bool {
        self.process_id.is_none() && self.finished_at.is_none()
    }

    /// Sent to the agent, and its run was not closed yet.
    pub fn unfinished(&self) -> bool {
        self.process_id.is_some() && self.finished_at.is_none()
    }

    /// Add a request to the open round (or start one) and hold the review.
    pub async fn create(
        pool: &SqlitePool,
        workspace_id: Uuid,
        items: &[String],
    ) -> Result<(), sqlx::Error> {
        let mut tx = pool.begin().await?;
        sqlx::query(
            "UPDATE change_requests SET review_state = 'held', released_at = NULL
              WHERE workspace_id = ?1 AND review_state = 'released'",
        )
        .bind(workspace_id)
        .execute(&mut *tx)
        .await?;
        // Round 1 is the initial development.
        sqlx::query(
            "INSERT INTO change_requests (id, workspace_id, round, items)
             VALUES (?1, ?2, COALESCE(
                 (SELECT MAX(round) + (MAX(review_state <> 'approved') = 0)
                    FROM change_requests
                   WHERE workspace_id = ?2
                     AND round = (SELECT MAX(round) FROM change_requests
                                   WHERE workspace_id = ?2)), 2), ?3)",
        )
        .bind(Uuid::new_v4())
        .bind(workspace_id)
        .bind(serde_json::to_string(items).unwrap_or_default())
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }

    pub async fn list(pool: &SqlitePool, workspace_id: Uuid) -> Result<Vec<Self>, sqlx::Error> {
        sqlx::query_as(
            // A run that just ended is still live until its commits are pushed;
            // past two minutes nobody is going to finish it (app closed).
            "SELECT c.*, ep.status AS process_status,
                    COALESCE(c.finished_at IS NULL AND c.process_id IS NOT NULL AND (
                        ep.status IN ('running', 'queued')
                        OR julianday(ep.completed_at) > julianday('now', '-2 minutes')
                        OR EXISTS (SELECT 1 FROM execution_processes r
                                     JOIN sessions s ON s.id = r.session_id
                                    WHERE s.workspace_id = c.workspace_id
                                      AND r.status = 'running'
                                      AND r.run_reason <> 'devserver')), 0) AS live
               FROM change_requests c
               LEFT JOIN execution_processes ep ON ep.id = c.process_id
              WHERE c.workspace_id = ?1 ORDER BY c.created_at, c.rowid",
        )
        .bind(workspace_id)
        .fetch_all(pool)
        .await
    }

    /// Hand the queued rows to the run `process_id`.
    pub async fn set_started(
        pool: &SqlitePool,
        ids: &[Uuid],
        process_id: Uuid,
        base_sha: Option<&str>,
    ) -> Result<(), sqlx::Error> {
        for id in ids {
            sqlx::query("UPDATE change_requests SET process_id = ?2, base_sha = ?3 WHERE id = ?1")
                .bind(id)
                .bind(process_id)
                .bind(base_sha)
                .execute(pool)
                .await?;
        }
        Ok(())
    }

    /// The agent's run ended and its commits are on the PR.
    pub async fn set_finished(
        pool: &SqlitePool,
        workspace_id: Uuid,
        commits: i64,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE change_requests SET commits = ?2, finished_at = datetime('now', 'subsec')
              WHERE workspace_id = ?1 AND process_id IS NOT NULL AND finished_at IS NULL",
        )
        .bind(workspace_id)
        .bind(commits)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// Forget requests that never reached the agent.
    pub async fn delete_queued(pool: &SqlitePool, workspace_id: Uuid) -> Result<(), sqlx::Error> {
        sqlx::query(
            "DELETE FROM change_requests
              WHERE workspace_id = ?1 AND process_id IS NULL AND finished_at IS NULL",
        )
        .bind(workspace_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// The user stopped the agent: what was still queued does not run either.
    pub async fn drop_queued(pool: &SqlitePool, workspace_id: Uuid) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE change_requests SET finished_at = datetime('now', 'subsec')
              WHERE workspace_id = ?1 AND process_id IS NULL AND finished_at IS NULL",
        )
        .bind(workspace_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// "Listo, revisar": let the gates and the review run on the round.
    pub async fn release(pool: &SqlitePool, workspace_id: Uuid) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE change_requests
                SET review_state = 'released', released_at = datetime('now', 'subsec')
              WHERE workspace_id = ?1 AND review_state = 'held'",
        )
        .bind(workspace_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// Whether the user is still asking for changes on the PR.
    pub async fn holds_pr(
        pool: &SqlitePool,
        repo_id: Uuid,
        pr_number: i64,
    ) -> Result<bool, sqlx::Error> {
        Self::has_state(pool, repo_id, pr_number, REVIEW_HELD).await
    }

    /// Whether the user sent a round to review and it is not approved yet.
    pub async fn awaits_review(
        pool: &SqlitePool,
        repo_id: Uuid,
        pr_number: i64,
    ) -> Result<bool, sqlx::Error> {
        Self::has_state(pool, repo_id, pr_number, REVIEW_RELEASED).await
    }

    async fn has_state(
        pool: &SqlitePool,
        repo_id: Uuid,
        pr_number: i64,
        state: &str,
    ) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT EXISTS(SELECT 1 FROM change_requests WHERE {OF_PR} AND review_state = ?3)"
        )))
        .bind(repo_id)
        .bind(pr_number)
        .bind(state)
        .fetch_one(pool)
        .await
    }

    /// The PR was approved at `reviewed_sha`: the round sent to review is
    /// covered, unless that is still the commit from before the round.
    pub async fn mark_approved(
        pool: &SqlitePool,
        repo_id: Uuid,
        pr_number: i64,
        reviewed_sha: &str,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE change_requests SET review_state = 'approved'
              WHERE {OF_PR} AND review_state = 'released'
                AND NOT EXISTS (SELECT 1 FROM change_requests o
                                 WHERE o.workspace_id = change_requests.workspace_id
                                   AND o.review_state = 'released' AND o.commits > 0
                                   AND o.base_sha = ?3)"
        )))
        .bind(repo_id)
        .bind(pr_number)
        .bind(reviewed_sha)
        .execute(pool)
        .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;

    async fn setup() -> (SqlitePool, Uuid, Uuid) {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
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
        (pool, ws, repo)
    }

    async fn ask_and_finish(pool: &SqlitePool, ws: Uuid, text: &str) {
        ChangeRequest::create(pool, ws, &[text.to_string()])
            .await
            .unwrap();
        let id = ChangeRequest::list(pool, ws)
            .await
            .unwrap()
            .last()
            .unwrap()
            .id;
        ChangeRequest::set_started(pool, &[id], Uuid::new_v4(), Some("base"))
            .await
            .unwrap();
        ChangeRequest::set_finished(pool, ws, 2).await.unwrap();
    }

    #[tokio::test]
    async fn a_round_lasts_until_it_is_approved() {
        let (pool, ws, repo) = setup().await;
        ask_and_finish(&pool, ws, "a").await;
        assert!(ChangeRequest::holds_pr(&pool, repo, 7).await.unwrap());

        // Asking again while the review runs takes the round back.
        ChangeRequest::release(&pool, ws).await.unwrap();
        assert!(!ChangeRequest::holds_pr(&pool, repo, 7).await.unwrap());
        assert!(ChangeRequest::awaits_review(&pool, repo, 7).await.unwrap());
        ask_and_finish(&pool, ws, "b").await;
        assert!(!ChangeRequest::awaits_review(&pool, repo, 7).await.unwrap());
        let rounds: Vec<i64> = ChangeRequest::list(&pool, ws)
            .await
            .unwrap()
            .iter()
            .map(|r| r.round)
            .collect();
        assert_eq!(rounds, vec![2, 2]);

        // An approval of the commit from before the round does not cover it.
        ChangeRequest::release(&pool, ws).await.unwrap();
        ChangeRequest::mark_approved(&pool, repo, 7, "base")
            .await
            .unwrap();
        assert!(ChangeRequest::awaits_review(&pool, repo, 7).await.unwrap());
        ChangeRequest::mark_approved(&pool, repo, 7, "new")
            .await
            .unwrap();
        assert!(!ChangeRequest::awaits_review(&pool, repo, 7).await.unwrap());

        ask_and_finish(&pool, ws, "c").await;
        assert_eq!(
            ChangeRequest::list(&pool, ws).await.unwrap()[2].round,
            3,
            "an approved round is closed"
        );
    }
}
