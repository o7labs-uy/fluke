//! El equipo visto por Fluke: qué perfiles hay, cómo les va y qué falta.
//!
//! Los huecos los detecta el código (acá), no el modelo: Fluke los recibe en
//! el bloque `[TEAM]` de cada turno y decide si proponer un perfil nuevo.

use db::models::worker::{
    ROLE_ANALYST, ROLE_DESIGNER, ROLE_DEVELOPER, ROLE_ORCHESTRATOR, ROLE_REVIEWER, STAGE_IMPLEMENT,
    Worker,
};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::services::config::{Config, TeamPriority};

/// Tareas terminadas por perfil que entran en sus números. Por cantidad y no
/// por fecha: después de un mes sin usar la app los números siguen sirviendo.
const STATS_TASKS: i64 = 50;
/// Desde cuántas tareas y con qué costo medio conviene mirar si un solo
/// perfil hace todo el desarrollo.
const COSTLY_MIN_TASKS: i64 = 10;
const COSTLY_AVG_USD: f64 = 3.0;

#[derive(Debug, Default, Clone, PartialEq)]
struct Stats {
    tasks: i64,
    failed: i64,
    change_requests: i64,
    avg_cost: Option<f64>,
}

async fn stats(pool: &SqlitePool, worker_id: Uuid) -> Result<Stats, sqlx::Error> {
    let row = sqlx::query(
        "WITH recent AS ( \
            SELECT status, cost_usd_total, workspace_id, repo_id FROM worker_tasks \
             WHERE worker_id = ?1 AND status IN ('done', 'failed') \
             ORDER BY completed_at DESC LIMIT ?2) \
         SELECT COUNT(*) AS tasks, \
                COALESCE(SUM(status = 'failed'), 0) AS failed, \
                AVG(NULLIF(cost_usd_total, 0)) AS avg_cost, \
                (SELECT COUNT(DISTINCT r.id) FROM recent t \
                   JOIN pull_requests p ON p.workspace_id = t.workspace_id \
                   JOIN review_rounds r ON r.repo_id = t.repo_id AND r.pr_number = p.pr_number \
                  WHERE r.verdict = 'request_changes') AS change_requests \
           FROM recent",
    )
    .bind(worker_id)
    .bind(STATS_TASKS)
    .fetch_one(pool)
    .await?;
    Ok(Stats {
        tasks: row.get("tasks"),
        failed: row.get("failed"),
        change_requests: row.get("change_requests"),
        avg_cost: row.get("avg_cost"),
    })
}

/// Qué optimiza el equipo según la prioridad de Settings. Lo leen Fluke (en
/// `[TEAM]`) y el Analyst (al resolver `"implementer": "auto"`).
pub fn priority_guidance(priority: TeamPriority) -> &'static str {
    match priority {
        TeamPriority::Costs => {
            "costs: prefer the cheaper models (haiku, sonnet) and use a stronger one only where \
             the cheap one keeps failing or being sent back"
        }
        TeamPriority::Quality => {
            "quality: prefer the strongest models (opus, fable) for the work that matters, \
             whatever they cost"
        }
        TeamPriority::Balanced => {
            "balanced: a mix, the simple and well-defined work on a cheap model and the hard or \
             cross-cutting work on a strong one"
        }
    }
}

/// Agente del perfil; sin agente propio, el global por defecto de Settings.
fn agent_name(w: &Worker, config: &Config) -> String {
    match w.executor {
        Some(agent) => agent.to_string(),
        None => format!("{} (default agent)", config.executor_profile.executor),
    }
}

fn model_name(w: &Worker) -> &str {
    w.model.as_deref().unwrap_or("default model")
}

/// `[TEAM]` de un turno: huecos primero, después un renglón por perfil.
pub async fn team_block(pool: &SqlitePool, config: &Config) -> Result<String, sqlx::Error> {
    let workers: Vec<Worker> = Worker::list_all(pool)
        .await?
        .into_iter()
        .filter(|w| w.role != ROLE_ORCHESTRATOR)
        .collect();
    let has = |role: &str| workers.iter().any(|w| w.role == role);
    // The milestone run hands issues to the first active developer unless
    // the plan names another implementer.
    let default_dev = workers.iter().find(|w| w.role == ROLE_DEVELOPER);

    let mut gaps = Vec::new();
    for (role, effect) in [
        (ROLE_ANALYST, "a brief cannot be sent"),
        (ROLE_DEVELOPER, "issues never start"),
        (ROLE_REVIEWER, "PRs are never reviewed nor approved"),
        (ROLE_DESIGNER, "design issues wait"),
    ] {
        if !has(role) {
            gaps.push(format!("no active {role}: {effect}"));
        }
    }
    if has(ROLE_REVIEWER)
        && !workers
            .iter()
            .any(|w| w.role == ROLE_REVIEWER && w.github_pat.is_some())
    {
        gaps.push(
            "the reviewer has no GitHub token: PRs are never reviewed (the user adds the token \
             of another GitHub account in the profile's settings)"
                .to_string(),
        );
    }

    let mut lines = Vec::new();
    let mut implementers = 0;
    let mut default_stats = Stats::default();
    for w in &workers {
        let s = stats(pool, w.id).await?;
        let flow = Worker::flow(pool, w.id).await?;
        let is_default = default_dev.is_some_and(|d| d.id == w.id);
        let mut line = format!(
            "- {} ({}, {}, {})",
            w.name,
            w.role,
            agent_name(w, config),
            model_name(w)
        );
        if is_default {
            line.push_str(", implements by default");
            default_stats = s.clone();
        }
        if flow.stage.as_deref() == Some(STAGE_IMPLEMENT) && w.role == ROLE_DEVELOPER && !is_default
        {
            implementers += 1;
        }
        if s.tasks > 0 {
            line.push_str(&format!(": last {} tasks, {} failed", s.tasks, s.failed));
            if s.change_requests > 0 {
                line.push_str(&format!(", {} change requests", s.change_requests));
            }
            if let Some(cost) = s.avg_cost {
                line.push_str(&format!(", ~${cost:.2} each"));
            }
        }
        lines.push(line);
    }
    if let (Some(dev), 0, Some(cost)) = (default_dev, implementers, default_stats.avg_cost)
        && default_stats.tasks >= COSTLY_MIN_TASKS
        && cost >= COSTLY_AVG_USD
    {
        gaps.push(format!(
            "{} ({}, {}) does every development issue at ~${cost:.2} each: a cheaper profile \
             could take the simple ones",
            dev.name,
            agent_name(dev, config),
            model_name(dev)
        ));
    }

    let gaps = if gaps.is_empty() {
        "Gaps: none detected.".to_string()
    } else {
        format!("Gaps:\n- {}", gaps.join("\n- "))
    };
    Ok(format!(
        "\n\n[TEAM]\nTeam priority (Settings): {}.\n{gaps}\nProfiles (role, agent, model):\n{}",
        priority_guidance(config.team_priority),
        if lines.is_empty() {
            "(none)".to_string()
        } else {
            lines.join("\n")
        }
    ))
}

#[cfg(test)]
mod tests {
    use db::models::worker::CreateWorker;

    use super::*;

    async fn pool() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("../db/migrations").run(&pool).await.unwrap();
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    async fn add(pool: &SqlitePool, name: &str, role: &str, model: &str) -> Worker {
        Worker::create(
            pool,
            &CreateWorker {
                name: name.into(),
                emoji: "x".into(),
                soul: String::new(),
                role: Some(role.into()),
                executor: None,
                model: Some(model.into()),
                github_pat: None,
                github_login: None,
                plan_mode: None,
            },
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn a_new_install_lists_the_roles_that_stop_the_work() {
        let pool = pool().await;
        let block = team_block(&pool, &Config::default()).await.unwrap();
        for role in ["analyst", "developer", "reviewer", "designer"] {
            assert!(block.contains(&format!("no active {role}")), "{block}");
        }
        add(&pool, "Rev", "reviewer", "opus").await;
        let block = team_block(&pool, &Config::default()).await.unwrap();
        assert!(!block.contains("no active reviewer"), "{block}");
        assert!(
            block.contains("the reviewer has no GitHub token"),
            "{block}"
        );
    }

    #[tokio::test]
    async fn one_costly_developer_is_a_gap_until_a_second_one_joins_the_flow() {
        let pool = pool().await;
        let dev = add(&pool, "Fullstack", "developer", "sonnet").await;
        for n in 0..COSTLY_MIN_TASKS {
            sqlx::query(
                "INSERT INTO worker_tasks (id, worker_id, repo_id, position, title, prompt, status, cost_usd_total) \
                 VALUES (?, ?, ?, ?, 't', 'p', 'done', 10.0)",
            )
            .bind(Uuid::new_v4())
            .bind(dev.id)
            .bind(Uuid::new_v4())
            .bind(n)
            .execute(&pool)
            .await
            .unwrap();
        }
        let block = team_block(&pool, &Config::default()).await.unwrap();
        assert!(block.contains("a cheaper profile"), "{block}");
        assert!(
            block.contains("Fullstack (developer, CLAUDE_CODE (default agent), sonnet), implements by default: last 10 tasks, 0 failed, ~$10.00 each"),
            "{block}"
        );

        let jr = add(&pool, "Frontend Jr", "developer", "haiku").await;
        Worker::set_flow(
            &pool,
            jr.id,
            Some(STAGE_IMPLEMENT),
            false,
            Some("UI simple"),
        )
        .await
        .unwrap();
        let block = team_block(&pool, &Config::default()).await.unwrap();
        assert!(!block.contains("a cheaper profile"), "{block}");
        assert!(block.contains("Frontend Jr (developer, CLAUDE_CODE (default agent), haiku)"), "{block}");
    }

    #[tokio::test]
    async fn each_profile_shows_its_agent_or_the_default_and_the_priority_is_included() {
        let pool = pool().await;
        let own = add(&pool, "Codex Dev", "developer", "gpt-5").await;
        sqlx::query("UPDATE workers SET executor = 'CODEX' WHERE id = ?")
            .bind(own.id)
            .execute(&pool)
            .await
            .unwrap();
        add(&pool, "Plain", "analyst", "opus").await;

        let block = team_block(&pool, &Config::default()).await.unwrap();
        assert!(block.contains("Codex Dev (developer, CODEX, gpt-5)"), "{block}");
        assert!(
            block.contains("Plain (analyst, CLAUDE_CODE (default agent), opus)"),
            "{block}"
        );
        assert!(block.contains("Team priority (Settings): balanced"), "{block}");

        for (priority, word) in [
            (TeamPriority::Costs, "costs: prefer the cheaper"),
            (TeamPriority::Quality, "quality: prefer the strongest"),
        ] {
            let config = Config {
                team_priority: priority,
                ..Config::default()
            };
            let block = team_block(&pool, &config).await.unwrap();
            assert!(block.contains(word), "{block}");
        }
    }

    #[tokio::test]
    async fn a_profile_without_model_shows_the_default_model() {
        let pool = pool().await;
        let w = add(&pool, "NoModel", "developer", "x").await;
        sqlx::query("UPDATE workers SET model = NULL WHERE id = ?")
            .bind(w.id)
            .execute(&pool)
            .await
            .unwrap();
        let block = team_block(&pool, &Config::default()).await.unwrap();
        assert!(
            block.contains("NoModel (developer, CLAUDE_CODE (default agent), default model)"),
            "{block}"
        );
    }

    #[tokio::test]
    async fn a_profile_created_by_fluke_is_a_plain_profile_that_stays_in_the_team() {
        // Fluke creates profiles through POST /api/workers: the same row as the
        // UI, tied to no mission or issue, so it is listed again on any later
        // turn (and after a restart, since it lives in the DB).
        let pool = pool().await;
        add(&pool, "Frontend Jr", "developer", "haiku").await;
        let first = team_block(&pool, &Config::default()).await.unwrap();
        let later = team_block(&pool, &Config::default()).await.unwrap();
        assert!(first.contains("Frontend Jr"), "{first}");
        assert_eq!(first, later);
        assert!(Worker::list_all(&pool).await.unwrap().iter().any(|w| w.name == "Frontend Jr"));
    }
}
