-- Changes the user asks for on an issue whose PR is already open. Each row is
-- one message to the agent; the rows that wait for the same review share a
-- `round`. While a row is `held`, no gate or review runs on the PR.
CREATE TABLE change_requests (
    id           BLOB PRIMARY KEY,
    workspace_id BLOB NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    round        INTEGER NOT NULL,
    items        TEXT NOT NULL,
    -- NULL: queued until the agent of the workspace is free.
    process_id   BLOB NULL,
    -- Worktree HEAD when the round started: what was there before it.
    base_sha     TEXT NULL,
    -- Commits of the round on top of `base_sha` when this row finished.
    commits      INTEGER NOT NULL DEFAULT 0,
    review_state TEXT NOT NULL DEFAULT 'held'
                 CHECK (review_state IN ('held', 'released', 'approved')),
    created_at   TEXT NOT NULL DEFAULT (datetime('now', 'subsec')),
    finished_at  TEXT NULL,
    released_at  TEXT NULL
);

CREATE INDEX idx_change_requests_workspace ON change_requests (workspace_id);
