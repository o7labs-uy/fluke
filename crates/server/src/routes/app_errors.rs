//! Finite snapshots work through direct HTTP, relay response signing and
//! WebRTC (both remote transports buffer the complete response body).
use std::{
    collections::BTreeMap,
    future::Future,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use utils::{
    app_errors::{self, AppErrorSummary, ErrorContext, FrontendReport, ReportedIssue},
    command_ext::NoWindowExt,
    shell::resolve_executable_path,
};

use crate::DeploymentImpl;

/// Repository that receives issues created from app errors.
const BUG_REPORT_REPO: &str = "o7labs-uy/fluke";
const MAX_TITLE_CHARS: usize = 100;
const MAX_LOG_LINES: usize = 50;
/// GitHub rejects bodies over 65536 chars; stay well below it.
const MAX_BODY_CHARS: usize = 60_000;
/// Budget for the stack and log sections, leaving room for the fixed fields.
const MAX_CONTEXT_CHARS: usize = 48_000;
/// Issues closed longer ago than this do not count: the error came back.
const RECENT_DAYS: i64 = 90;
/// How long a new error may stay hidden while its issue is searched.
const LOOKUP_GRACE: Duration = Duration::from_secs(5);
const LOOKUP_WINDOW: Duration = Duration::from_secs(60);
/// GitHub allows 30 searches per minute, shared with the rest of the account.
const MAX_LOOKUPS_PER_WINDOW: usize = 10;

pub fn router() -> Router<DeploymentImpl> {
    Router::new()
        .route("/app-errors/report", post(report))
        .route("/app-errors", get(snapshot))
        .route("/app-errors/{fingerprint}/ignore", post(ignore))
        .route("/app-errors/{fingerprint}/report-bug", post(report_bug))
        .route("/app-errors/{fingerprint}/report-preview", get(report_preview))
        .layer(DefaultBodyLimit::max(32 * 1024))
}

fn valid_fingerprint(fingerprint: &str) -> bool {
    fingerprint.len() == 15
        && fingerprint.starts_with("fp-")
        && fingerprint[3..]
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReportBugRequest {
    /// UI route where the notice was visible when the user reported it.
    screen: String,
}

fn iso(millis: i64) -> String {
    chrono::DateTime::from_timestamp_millis(millis)
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        .unwrap_or_else(|| millis.to_string())
}

/// Single-line title derived from the first line of the message.
fn issue_title(message: &str) -> String {
    let first = message.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let line = first.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut title: String = line.chars().take(MAX_TITLE_CHARS).collect();
    if line.chars().count() > MAX_TITLE_CHARS {
        title.push('\u{2026}');
    }
    format!("App error: {title}")
}

/// Fence longer than any backtick run inside `text`, so it cannot be closed early.
fn fenced(text: &str) -> String {
    let mut longest = 0;
    let mut run = 0;
    for c in text.chars() {
        run = if c == '`' { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let fence = "`".repeat((longest + 1).max(3));
    format!("{fence}\n{text}\n{fence}")
}

const TRUNCATED: &str = "\n... (truncated)";

/// First `max` chars of `text`, with a marker when something was cut.
fn truncate_head(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push_str(TRUNCATED);
    out
}

/// Newest log lines that fit in `max` chars; the oldest ones are dropped first.
fn fit_log(logs: &[String], max: usize) -> String {
    let skip = logs.len().saturating_sub(MAX_LOG_LINES);
    let mut kept: Vec<String> = Vec::new();
    let mut used = 0;
    for line in logs[skip..].iter().rev() {
        let len = line.chars().count() + 1;
        if used + len > max {
            if kept.is_empty() {
                // Even the newest line is too long: keep its head.
                kept.push(truncate_head(line, max));
            }
            kept.insert(0, "... (older log lines omitted)".to_owned());
            break;
        }
        used += len;
        kept.insert(0, line.clone());
    }
    kept.join("\n")
}

/// Stack and log sections from the captured context (empty when none), within
/// `budget` chars: stacks are truncated and the oldest log lines dropped first.
fn context_sections(context: &ErrorContext, budget: usize) -> String {
    let mut out = String::new();
    let mut section = |title: &str, text: &str| {
        let text = text.trim();
        if !text.is_empty() {
            out.push_str(&format!("## {title}\n\n{}\n\n", fenced(text)));
        }
    };
    let stack_cap = budget / 4;
    let stack = context.stack.as_deref().map(|t| truncate_head(t, stack_cap));
    let component = context
        .component_stack
        .as_deref()
        .map(|t| truncate_head(t, stack_cap));
    let used = stack.as_ref().map_or(0, |t| t.chars().count())
        + component.as_ref().map_or(0, |t| t.chars().count());
    if let Some(stack) = &stack {
        section("Stack", stack);
    }
    if let Some(stack) = &component {
        section("Component stack", stack);
    }
    section("Recent log", &fit_log(&context.logs, budget.saturating_sub(used)));
    out
}

/// Body of the issue. Everything except the fingerprint line is redacted (home
/// paths, user names, emails, known tokens) because it is published. The
/// fingerprint is appended after redaction and after the size cap, so the
/// duplicate search always finds it and GitHub never rejects the body for size.
fn issue_body(error: &AppErrorSummary, context: Option<&ErrorContext>, screen: &str) -> String {
    let mut budget = MAX_CONTEXT_CHARS;
    loop {
        let extra = context
            .map(|c| context_sections(c, budget))
            .unwrap_or_default();
        let body = app_errors::redact(&issue_body_raw(error, &extra, screen));
        // Redaction may lengthen a few paths; shrink the context until it fits.
        if body.chars().count() <= MAX_BODY_CHARS || budget < 1_000 {
            return format!("{body}Fingerprint: {}\n", error.fingerprint);
        }
        budget /= 2;
    }
}

fn issue_body_raw(error: &AppErrorSummary, extra: &str, screen: &str) -> String {
    let screen = screen.split_whitespace().collect::<Vec<_>>().join(" ");
    format!(
        "Reported from the app error notice.\n\n\
         ## Message\n\n{message}\n\n\
         ## When\n\n\
         - First seen: {first} (UTC)\n\
         - Last seen: {last} (UTC)\n\
         - Occurrences: {count}\n\n\
         ## Where\n\n\
         - Screen: `{screen}` (UI route open when the notice was reported; the error may have happened on an earlier screen)\n\
         - Source: `{source}`\n\
         - Location: `{location}`\n\n\
         {extra}## Environment\n\n\
         - App version: {version}\n\
         - OS: {os}\n\n",
        extra = extra,
        message = fenced(&error.message),
        first = iso(error.first_seen),
        last = iso(error.last_seen),
        count = error.count,
        source = error.source,
        location = error.location.replace('`', "'"),
        screen = screen.replace('`', "'"),
        version = utils::version::APP_VERSION,
        os = std::env::consts::OS,
    )
}

/// Why a report failed. `code` is a stable identifier the UI translates;
/// `detail` carries the raw first stderr line only for `other`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
struct ReportFailure {
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
}

impl ReportFailure {
    fn code(code: &'static str) -> Self {
        Self { code, detail: None }
    }
}

/// Maximum time `gh` may take, so a hung process cannot hold the report lock.
const GH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// Classify a failed `gh` call; never includes a stack or token.
fn gh_failure(stderr: &str) -> ReportFailure {
    let lower = stderr.to_lowercase();
    let code = if lower.contains("gh auth login")
        || lower.contains("not logged in")
        || lower.contains("http 401")
        || lower.contains("bad credentials")
    {
        "auth"
    } else if lower.contains("http 403") || lower.contains("forbidden") {
        "forbidden"
    } else if lower.contains("http 404") || lower.contains("not found") {
        "not_found"
    } else if lower.contains("http 422") {
        "rejected"
    } else if lower.contains("http 429") || lower.contains("rate limit") {
        "rate_limited"
    } else if lower.contains("dial tcp")
        || lower.contains("could not resolve")
        || lower.contains("timeout")
        || lower.contains("network")
        || lower.contains("connection")
    {
        "network"
    } else {
        let line: String = stderr
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("unknown error")
            .chars()
            .take(200)
            .collect();
        return ReportFailure {
            code: "other",
            detail: Some(line),
        };
    };
    ReportFailure::code(code)
}

async fn run_gh_create(payload: Vec<u8>, pat: Option<String>) -> Result<String, ReportFailure> {
    let path = format!("repos/{BUG_REPORT_REPO}/issues");
    run_gh_api(&[&path, "--method", "POST", "--input", "-"], payload, pat).await
}

/// Run `gh api` with `payload` on stdin; returns stdout.
/// `pat` is the token configured in Settings -> GitHub, if any.
async fn run_gh_api(
    args: &[&str],
    payload: Vec<u8>,
    pat: Option<String>,
) -> Result<String, ReportFailure> {
    use std::process::Stdio;

    use tokio::{io::AsyncWriteExt, process::Command};

    let gh = resolve_executable_path("gh")
        .await
        .ok_or_else(|| ReportFailure::code("gh_missing"))?;
    let mut cmd = Command::new(gh);
    cmd.arg("api").args(args);
    if let Some(pat) = pat.filter(|t| !t.is_empty()) {
        cmd.env("GH_TOKEN", &pat).env("GITHUB_TOKEN", &pat);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    cmd.no_window();
    let mut child = cmd.spawn().map_err(|_| ReportFailure::code("gh_missing"))?;
    let run = async {
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(&payload)
                .await
                .map_err(|_| ReportFailure::code("unexpected"))?;
        }
        child
            .wait_with_output()
            .await
            .map_err(|_| ReportFailure::code("unexpected"))
    };
    // On timeout the future is dropped, and kill_on_drop ends the process.
    let output = tokio::time::timeout(GH_TIMEOUT, run)
        .await
        .map_err(|_| ReportFailure::code("network"))??;
    if !output.status.success() {
        return Err(gh_failure(&String::from_utf8_lossy(&output.stderr)));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn parse_created(stdout: &str) -> Option<ReportedIssue> {
    let value: serde_json::Value = serde_json::from_str(stdout).ok()?;
    Some(ReportedIssue {
        number: value.get("number")?.as_i64()?,
        url: value.get("html_url")?.as_str()?.to_owned(),
    })
}

fn search_query(fingerprint: &str) -> String {
    format!("repo:{BUG_REPORT_REPO} is:issue in:body \"{fingerprint}\"")
}

/// Issue already reported for `fingerprint`: open, or closed since `cutoff`.
/// An incomplete answer is an error, never "not reported".
fn parse_search(
    stdout: &str,
    fingerprint: &str,
    cutoff: chrono::DateTime<chrono::Utc>,
) -> Result<Option<ReportedIssue>, ReportFailure> {
    #[derive(Deserialize)]
    struct Search {
        total_count: usize,
        incomplete_results: bool,
        items: Vec<Item>,
    }
    #[derive(Deserialize)]
    struct Item {
        number: i64,
        html_url: String,
        state: String,
        body: Option<String>,
        closed_at: Option<chrono::DateTime<chrono::Utc>>,
    }
    let search: Search =
        serde_json::from_str(stdout).map_err(|_| ReportFailure::code("unexpected"))?;
    let complete = !search.incomplete_results && search.total_count <= search.items.len();
    let found = search
        .items
        .into_iter()
        .filter(|item| {
            item.body.as_deref().is_some_and(|body| {
                body.split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
                    .any(|word| word == fingerprint)
            })
        })
        .filter(|item| item.state == "open" || item.closed_at.is_some_and(|at| at >= cutoff))
        // Prefer the open issue, then the oldest one: duplicates point there.
        .min_by_key(|item| (item.state != "open", item.number));
    match found {
        Some(item) => Ok(Some(ReportedIssue {
            number: item.number,
            url: item.html_url,
        })),
        None if complete => Ok(None),
        None => Err(ReportFailure::code("unexpected")),
    }
}

/// Search with the same `gh` session that creates the issues, so no GitHub
/// token has to be shipped inside the app.
async fn find_existing(
    fingerprint: String,
    pat: Option<String>,
) -> Result<Option<ReportedIssue>, ReportFailure> {
    let query = format!("q={}", search_query(&fingerprint));
    let args = [
        "search/issues",
        "--method",
        "GET",
        "-f",
        &query,
        "-F",
        "per_page=100",
    ];
    let stdout = run_gh_api(&args, Vec::new(), pat).await?;
    let cutoff = chrono::Utc::now() - chrono::Duration::days(RECENT_DAYS);
    parse_search(&stdout, &fingerprint, cutoff)
}

/// Background searches: one per error while it stays active, whatever the
/// result. "Report as bug" searches again, so a failure here never duplicates.
#[derive(Default)]
struct Lookups {
    /// `Some` while the search runs; `None` once it ended or was skipped.
    entries: BTreeMap<String, Option<Instant>>,
    window: Option<(Instant, usize)>,
    backoff: Option<Instant>,
}

static LOOKUPS: Mutex<Lookups> = Mutex::new(Lookups {
    entries: BTreeMap::new(),
    window: None,
    backoff: None,
});

impl Lookups {
    /// Register the errors not seen yet; returns the fingerprints to search.
    fn start(&mut self, errors: &[AppErrorSummary], now: Instant) -> Vec<String> {
        // The error store is bounded, so forgetting evicted errors bounds this.
        self.entries
            .retain(|fingerprint, _| errors.iter().any(|e| &e.fingerprint == fingerprint));
        let mut started = Vec::new();
        for error in errors {
            if error.issue.is_some() || self.entries.contains_key(&error.fingerprint) {
                continue;
            }
            let (since, used) = self
                .window
                .filter(|(since, _)| now.duration_since(*since) < LOOKUP_WINDOW)
                .unwrap_or((now, 0));
            let allowed =
                used < MAX_LOOKUPS_PER_WINDOW && self.backoff.is_none_or(|until| until <= now);
            if allowed {
                self.window = Some((since, used + 1));
                started.push(error.fingerprint.clone());
            }
            self.entries
                .insert(error.fingerprint.clone(), allowed.then_some(now));
        }
        started
    }

    fn finish(&mut self, fingerprint: &str, failed: bool, now: Instant) {
        if let Some(entry) = self.entries.get_mut(fingerprint) {
            *entry = None;
        }
        if failed {
            self.backoff = Some(now + LOOKUP_WINDOW);
        }
    }

    /// Still being searched, within the time a notice may be held back.
    fn pending(&self, fingerprint: &str, now: Instant) -> bool {
        self.entries
            .get(fingerprint)
            .copied()
            .flatten()
            .is_some_and(|started| now.duration_since(started) < LOOKUP_GRACE)
    }
}

/// Active errors, holding back the new ones until their search ends so an
/// already reported error never asks the user to report it.
fn errors_with_lookup<F, Fut>(lookups: &'static Mutex<Lookups>, search: F) -> Vec<AppErrorSummary>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<Option<ReportedIssue>, ReportFailure>> + Send + 'static,
{
    let (_, mut errors) = app_errors::snapshot();
    let now = Instant::now();
    let Ok(mut state) = lookups.lock() else {
        return errors;
    };
    for fingerprint in state.start(&errors, now) {
        let found = search(fingerprint.clone());
        tokio::spawn(async move {
            let result = found.await;
            let failed = result.is_err();
            if let Ok(Some(issue)) = result {
                app_errors::set_reported(&fingerprint, issue);
            }
            if let Ok(mut state) = lookups.lock() {
                state.finish(&fingerprint, failed, Instant::now());
            }
        });
    }
    errors.retain(|e| e.issue.is_some() || !state.pending(&e.fingerprint, now));
    errors
}

/// Exactly what would be published: title and redacted body, with the stack
/// and log context captured for this error. Used by the preview and by create.
fn build_report(error: &AppErrorSummary, fingerprint: &str, screen: &str) -> (String, String) {
    let context = app_errors::find_error(fingerprint).map(|e| e.context);
    (
        issue_title(&app_errors::redact(&error.message)),
        issue_body(error, context.as_ref(), screen),
    )
}

#[derive(Debug, Deserialize)]
struct PreviewQuery {
    #[serde(default)]
    screen: String,
}

/// Preview shown to the user before authorizing; nothing is sent anywhere.
async fn report_preview(
    Path(fingerprint): Path<String>,
    axum::extract::Query(query): axum::extract::Query<PreviewQuery>,
) -> Response {
    if !valid_fingerprint(&fingerprint) || query.screen.len() > 512 {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match app_errors::find(&fingerprint) {
        Some(error) => {
            let (title, body) = build_report(&error, &fingerprint, &query.screen);
            Json(serde_json::json!({ "title": title, "body": body })).into_response()
        }
        None => (StatusCode::NOT_FOUND, Json(ReportFailure::code("gone"))).into_response(),
    }
}

/// Serializes reports so a double click cannot create two issues.
static REPORT_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn report_bug_with<S, F, Fut>(
    fingerprint: &str,
    screen: &str,
    existing: S,
    create: F,
) -> Result<ReportedIssue, (StatusCode, ReportFailure)>
where
    S: Future<Output = Result<Option<ReportedIssue>, ReportFailure>>,
    F: FnOnce(Vec<u8>) -> Fut,
    Fut: Future<Output = Result<String, ReportFailure>>,
{
    let _guard = REPORT_LOCK.lock().await;
    let error = app_errors::find(fingerprint)
        .ok_or((StatusCode::NOT_FOUND, ReportFailure::code("gone")))?;
    if let Some(issue) = error.issue {
        return Ok(issue);
    }
    // Another installation may have reported it. If GitHub cannot say, creating
    // would risk a duplicate: fail, and the user can retry.
    if let Some(issue) = existing
        .await
        .map_err(|failure| (StatusCode::BAD_GATEWAY, failure))?
    {
        app_errors::set_reported(fingerprint, issue.clone());
        return Ok(issue);
    }
    let (title, body) = build_report(&error, fingerprint, screen);
    let payload = serde_json::to_vec(&serde_json::json!({
        "title": title,
        "body": body,
        "labels": ["bug"],
    }))
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            ReportFailure::code("unexpected"),
        )
    })?;
    let stdout = create(payload)
        .await
        .map_err(|failure| (StatusCode::BAD_GATEWAY, failure))?;
    let issue = parse_created(&stdout)
        .ok_or((StatusCode::BAD_GATEWAY, ReportFailure::code("unexpected")))?;
    app_errors::set_reported(fingerprint, issue.clone());
    Ok(issue)
}

async fn report_bug(
    State(deployment): State<DeploymentImpl>,
    Path(fingerprint): Path<String>,
    Json(request): Json<ReportBugRequest>,
) -> Response {
    if !valid_fingerprint(&fingerprint) || request.screen.len() > 512 {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let pat = crate::routes::github::configured_pat(&deployment).await;
    let existing = find_existing(fingerprint.clone(), pat.clone());
    match report_bug_with(&fingerprint, &request.screen, existing, |payload| {
        run_gh_create(payload, pat)
    })
    .await
    {
        Ok(issue) => Json(issue).into_response(),
        Err((status, failure)) => (status, Json(failure)).into_response(),
    }
}

async fn report(Json(report): Json<FrontendReport>) -> StatusCode {
    if report.source != "frontend"
        || report.message.trim().is_empty()
        || report.message.len() > 4096
        || report.location.as_ref().is_some_and(|v| v.len() > 4096)
        || report.stack.as_ref().is_some_and(|v| v.len() > 8192)
        || report
            .component_stack
            .as_ref()
            .is_some_and(|v| v.len() > 8192)
    {
        return StatusCode::BAD_REQUEST;
    }
    // B sends the first application stack frame as location. Remove machine
    // prefixes here as well so reports from different installations agree.
    let location = report
        .location
        .as_deref()
        .or_else(|| {
            report.stack.as_deref().and_then(|stack| {
                stack
                    .lines()
                    .find(|line| line.contains("/src/") || line.contains("/assets/"))
            })
        })
        .unwrap_or("frontend");
    let location = app_errors::normalized_location(location);
    app_errors::record(
        &report.message,
        &location,
        "frontend",
        ErrorContext {
            stack: report.stack,
            component_stack: report.component_stack,
            ..Default::default()
        },
    );
    StatusCode::NO_CONTENT
}

async fn ignore(Path(fingerprint): Path<String>) -> StatusCode {
    if !valid_fingerprint(&fingerprint) {
        return StatusCode::BAD_REQUEST;
    }
    if app_errors::ignore(&fingerprint) {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn snapshot(State(deployment): State<DeploymentImpl>) -> Json<serde_json::Value> {
    let pat = crate::routes::github::configured_pat(&deployment).await;
    snapshot_body(errors_with_lookup(&LOOKUPS, |fingerprint| {
        find_existing(fingerprint, pat.clone())
    }))
}

fn snapshot_body(errors: Vec<AppErrorSummary>) -> Json<serde_json::Value> {
    static SESSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let session = SESSION.get_or_init(|| uuid::Uuid::new_v4().to_string());
    // Analysis context stays server-side; the response always ends, allowing
    // relay signing and WebRTC to serialize it before delivering it to the UI.
    Json(serde_json::json!({ "session_id": session, "errors": errors }))
}

#[cfg(test)]
mod tests {
    use axum::{body::to_bytes, response::IntoResponse};

    use super::*;

    #[tokio::test]
    async fn snapshots_end_for_whole_body_transports_and_include_updates() {
        let message = "Finite snapshot transport test";
        let location = "server finite-snapshot-test.rs:1";
        let fingerprint = app_errors::fingerprint(message, location);
        app_errors::record(message, location, "backend", ErrorContext::default());
        let mut session = None;
        for count in 1..=2 {
            // Same complete-body operation required by relay response signing
            // and WebRTC. An infinite SSE would time out instead of delivering.
            let response = snapshot_body(app_errors::snapshot().1).into_response();
            let bytes = tokio::time::timeout(
                std::time::Duration::from_secs(1),
                to_bytes(response.into_body(), 1024 * 1024),
            )
            .await
            .unwrap()
            .unwrap();
            let snapshot: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            let current = snapshot["session_id"].as_str().unwrap().to_owned();
            if let Some(session) = &session {
                assert_eq!(session, &current);
            }
            session = Some(current);
            let error = snapshot["errors"]
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["fingerprint"] == fingerprint)
                .unwrap();
            assert_eq!(error["count"], count);
            assert!(error.get("context").is_none());
            if count == 1 {
                app_errors::record(message, location, "backend", ErrorContext::default());
            }
        }
    }

    fn sample(message: &str) -> AppErrorSummary {
        AppErrorSummary {
            fingerprint: "fp-0123456789ab".into(),
            message: message.into(),
            location: "server a.rs:1".into(),
            source: "backend".into(),
            count: 3,
            first_seen: 1_700_000_000_000,
            last_seen: 1_700_000_060_000,
            issue: None,
        }
    }

    #[test]
    fn title_is_single_line_and_trimmed() {
        let title = issue_title(&format!("first line\nsecond {}", "x".repeat(10)));
        assert_eq!(title, "App error: first line");
        let long = issue_title(&"y".repeat(500));
        assert_eq!(
            long.chars().count(),
            "App error: ".len() + MAX_TITLE_CHARS + 1
        );
        assert!(!long.contains('\n'));
    }

    #[test]
    fn body_has_required_fields() {
        let body = issue_body(&sample("boom ``` fence"), None, "/workspaces/abc");
        assert!(body.contains("boom ``` fence"));
        assert!(body.contains("fp-0123456789ab"));
        assert!(body.contains("2023-11-14T22:13:20Z"));
        assert!(body.contains("2023-11-14T22:14:20Z"));
        assert!(body.contains("Occurrences: 3"));
        assert!(body.contains("/workspaces/abc"));
        assert!(body.contains("server a.rs:1"));
        assert!(body.contains("````\nboom ``` fence\n````"));
    }

    #[test]
    fn body_stays_under_the_github_limit_and_ends_with_the_fingerprint() {
        let context = ErrorContext {
            stack: Some("s".repeat(4096)),
            component_stack: Some("c".repeat(4096)),
            logs: (0..50).map(|i| format!("{i}{}", "l".repeat(4095))).collect(),
            ..Default::default()
        };
        let body = issue_body(&sample("boom"), Some(&context), "/");
        assert!(body.chars().count() <= 65_000, "{}", body.chars().count());
        assert!(body.ends_with("Fingerprint: fp-0123456789ab\n"));
        // Oldest log lines go first; the newest one survives.
        assert!(body.contains(&format!("49{}", "l".repeat(100))));
        assert!(body.contains("omitted"));
        // Preview and create share this builder, so both are capped.
    }

    #[test]
    fn body_includes_stack_and_log_redacted_and_keeps_fingerprint() {
        let context = ErrorContext {
            stack: Some("at /home/alice/app/src/a.rs:1".into()),
            logs: vec!["INFO ok".into(), "WARN token=supersecret1".into()],
            ..Default::default()
        };
        let body = issue_body(&sample("boom in /Users/bob/x"), Some(&context), "/");
        assert!(body.contains("## Stack"));
        assert!(body.contains("## Recent log"));
        assert!(body.contains("INFO ok"));
        assert!(body.contains("Fingerprint: fp-0123456789ab"));
        for leaked in ["alice", "bob", "supersecret1"] {
            assert!(!body.contains(leaked), "{leaked} leaked: {body}");
        }
    }

    #[tokio::test]
    async fn report_is_idempotent_and_failures_are_retryable() {
        let message = "Report bug idempotency test";
        let location = "server report-bug-test.rs:1";
        let fingerprint = app_errors::fingerprint(message, location);
        assert_eq!(
            report_bug_with(&fingerprint, "/", async { Ok(None) }, |_| async {
                Ok(String::new())
            })
            .await
            .unwrap_err()
            .0,
            StatusCode::NOT_FOUND
        );
        app_errors::record(message, location, "backend", ErrorContext::default());
        let failed = report_bug_with(&fingerprint, "/", async { Ok(None) }, |_| async {
            Err(ReportFailure::code("network"))
        })
        .await
        .unwrap_err();
        assert_eq!(failed.0, StatusCode::BAD_GATEWAY);
        assert!(app_errors::find(&fingerprint).unwrap().issue.is_none());
        let created = report_bug_with(
            &fingerprint,
            "/",
            async { Ok(None) },
            |payload| async move {
                let v: serde_json::Value = serde_json::from_slice(&payload).unwrap();
                assert_eq!(v["labels"][0], "bug");
                Ok(
                    r#"{"number":42,"html_url":"https://github.com/o7labs-uy/fluke/issues/42"}"#
                        .into(),
                )
            },
        )
        .await
        .unwrap();
        assert_eq!(created.number, 42);
        // A second create call would fail here, so Ok proves it never ran.
        let again = report_bug_with(&fingerprint, "/", async { Ok(None) }, |_| async {
            Err(ReportFailure::code("unexpected"))
        })
        .await
        .unwrap();
        assert_eq!(again, created);
        assert_eq!(app_errors::find(&fingerprint).unwrap().issue, Some(created));
    }

    #[tokio::test]
    async fn report_links_an_existing_issue_and_never_creates_blindly() {
        let message = "Report bug already reported test";
        let location = "server already-reported-test.rs:1";
        let fingerprint = app_errors::fingerprint(message, location);
        app_errors::record(message, location, "backend", ErrorContext::default());
        let must_not_create = |_| async { panic!("must not create an issue") };
        let unknown = async { Err(ReportFailure::code("rate_limited")) };
        let failed = report_bug_with(&fingerprint, "/", unknown, must_not_create)
            .await
            .unwrap_err();
        assert_eq!(failed.1.code, "rate_limited");
        let issue = ReportedIssue {
            number: 7,
            url: "https://github.com/o7labs-uy/fluke/issues/7".into(),
        };
        let found = issue.clone();
        let linked = report_bug_with(
            &fingerprint,
            "/",
            async { Ok(Some(found)) },
            must_not_create,
        )
        .await
        .unwrap();
        assert_eq!(linked, issue);
        assert_eq!(app_errors::find(&fingerprint).unwrap().issue, Some(issue));
    }

    #[tokio::test]
    async fn new_errors_wait_for_one_search_and_then_carry_the_issue() {
        let message = "Lookup hold back test";
        let location = "server lookup-hold-back-test.rs:1";
        let fingerprint = app_errors::fingerprint(message, location);
        app_errors::record(message, location, "backend", ErrorContext::default());
        let lookups: &'static Mutex<Lookups> = Box::leak(Box::default());
        let searches = std::sync::atomic::AtomicUsize::new(0);
        let gate = std::sync::Arc::new(tokio::sync::Notify::new());
        // The store is shared with other tests: only this error matters here.
        let poll = || {
            errors_with_lookup(lookups, |fp| {
                let own = fp == fingerprint;
                if own {
                    searches.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
                let gate = gate.clone();
                async move {
                    if !own {
                        return Ok(None);
                    }
                    gate.notified().await;
                    Ok(Some(ReportedIssue {
                        number: 9,
                        url: "https://github.com/o7labs-uy/fluke/issues/9".into(),
                    }))
                }
            })
            .into_iter()
            .find(|e| e.fingerprint == fingerprint)
        };
        assert!(poll().is_none());
        assert!(poll().is_none());
        gate.notify_one();
        let shown = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                if let Some(error) = poll() {
                    return error;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert_eq!(shown.issue.unwrap().number, 9);
        assert_eq!(searches.load(std::sync::atomic::Ordering::Relaxed), 1);
    }

    #[test]
    fn lookups_are_bounded_and_a_slow_or_failed_search_still_shows_the_error() {
        let errors: Vec<_> = (0..MAX_LOOKUPS_PER_WINDOW + 1)
            .map(|i| AppErrorSummary {
                fingerprint: format!("fp-{i:012x}"),
                ..sample("boom")
            })
            .collect();
        let now = Instant::now();
        let mut lookups = Lookups::default();
        assert_eq!(lookups.start(&errors, now).len(), MAX_LOOKUPS_PER_WINDOW);
        let over_budget = &errors[MAX_LOOKUPS_PER_WINDOW].fingerprint;
        assert!(!lookups.pending(over_budget, now));
        let first = &errors[0].fingerprint;
        assert!(lookups.pending(first, now));
        assert!(!lookups.pending(first, now + LOOKUP_GRACE));
        lookups.finish(first, true, now);
        assert!(!lookups.pending(first, now));
        // Repeats never search again, and a failure pauses new searches.
        assert!(lookups.start(&errors, now).is_empty());
        let other = [AppErrorSummary {
            fingerprint: "fp-ffffffffffff".into(),
            ..sample("other")
        }];
        assert!(lookups.start(&other, now).is_empty());
        assert_eq!(lookups.entries.len(), 1);
        let later = [AppErrorSummary {
            fingerprint: "fp-eeeeeeeeeeee".into(),
            ..sample("later")
        }];
        assert_eq!(lookups.start(&later, now + LOOKUP_WINDOW).len(), 1);
    }

    #[test]
    fn search_only_accepts_the_exact_fingerprint_open_or_recently_closed() {
        let fp = "fp-0123456789ab";
        assert_eq!(
            search_query(fp),
            "repo:o7labs-uy/fluke is:issue in:body \"fp-0123456789ab\""
        );
        let cutoff = "2026-07-09T00:00:00Z".parse().unwrap();
        let item = |number: i64, state: &str, closed: Option<&str>, body: &str| {
            serde_json::json!({
                "number": number, "state": state, "closed_at": closed, "body": body,
                "html_url": format!("https://github.com/o7labs-uy/fluke/issues/{number}"),
            })
        };
        let search = |items: Vec<serde_json::Value>, incomplete: bool, missing: usize| {
            let raw = serde_json::json!({
                "total_count": items.len() + missing,
                "incomplete_results": incomplete,
                "items": items,
            });
            parse_search(&raw.to_string(), fp, cutoff).map(|i| i.map(|i| i.number))
        };
        let line = "Fingerprint: fp-0123456789ab\n";
        let recent = Some("2026-07-10T00:00:00Z");
        let old = Some("2026-07-08T23:59:59Z");
        assert_eq!(search(vec![], false, 0), Ok(None));
        assert_eq!(
            search(vec![item(1, "open", None, line)], false, 0),
            Ok(Some(1))
        );
        assert_eq!(
            search(vec![item(1, "closed", recent, line)], false, 0),
            Ok(Some(1))
        );
        assert_eq!(
            search(vec![item(1, "closed", old, line)], false, 0),
            Ok(None)
        );
        assert_eq!(
            search(vec![item(1, "open", None, "fp-0123456789abc")], false, 0),
            Ok(None)
        );
        let both = vec![item(1, "closed", recent, line), item(2, "open", None, line)];
        assert_eq!(search(both, false, 0), Ok(Some(2)));
        assert!(search(vec![], true, 0).is_err());
        assert!(search(vec![], false, 1).is_err());
        assert!(parse_search("not json", fp, cutoff).is_err());
        // What issue_body writes is what the search looks for.
        let body = issue_body(&sample("boom"), None, "/");
        assert_eq!(
            search(vec![item(3, "open", None, &body)], false, 0),
            Ok(Some(3))
        );
    }

    #[test]
    fn gh_failures_are_readable() {
        assert_eq!(gh_failure("HTTP 403: Forbidden").code, "forbidden");
        assert_eq!(gh_failure("please run: gh auth login").code, "auth");
        assert_eq!(
            gh_failure("dial tcp: lookup api.github.com").code,
            "network"
        );
        let other = gh_failure(
            "
weird failure
second",
        );
        assert_eq!(
            (other.code, other.detail.as_deref()),
            ("other", Some("weird failure"))
        );
    }

    #[tokio::test]
    async fn frontend_contract_validates_before_recording() {
        let body = serde_json::json!({
            "source": "frontend", "message": "Frontend contract test failure",
            "stack": "Error\n at http://localhost:3000/src/report-contract.ts:10:1",
            "location": null, "component_stack": null,
        });
        let valid: FrontendReport = serde_json::from_value(body.clone()).unwrap();
        assert_eq!(report(Json(valid)).await, StatusCode::NO_CONTENT);
        let errors = app_errors::snapshot().1;
        assert!(
            errors
                .iter()
                .any(|e| e.source == "frontend" && e.location == "at src/report-contract.ts:10:1")
        );
        for message in [String::new(), "x".repeat(4097)] {
            let mut invalid: FrontendReport = serde_json::from_value(body.clone()).unwrap();
            invalid.message = message;
            assert_eq!(report(Json(invalid)).await, StatusCode::BAD_REQUEST);
        }
        let mut invalid: FrontendReport = serde_json::from_value(body).unwrap();
        invalid.source = "backend".into();
        assert_eq!(report(Json(invalid)).await, StatusCode::BAD_REQUEST);
        assert_eq!(
            ignore(Path("invalid".into())).await,
            StatusCode::BAD_REQUEST
        );
    }
}
