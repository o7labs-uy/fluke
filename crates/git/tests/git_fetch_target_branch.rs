//! Base of a new workspace when the local target branch lags behind its remote.

use std::path::{Path, PathBuf};

use git::{GitCli, GitService};
use tempfile::TempDir;

fn git(dir: &Path, args: &[&str]) -> String {
    GitCli::new().git(dir, args).unwrap().trim().to_string()
}

fn commit(dir: &Path, file: &str) -> String {
    std::fs::write(dir.join(file), file).unwrap();
    git(dir, &["add", "-A"]);
    git(dir, &["commit", "-m", file]);
    git(dir, &["rev-parse", "HEAD"])
}

fn configure_user(dir: &Path) {
    git(dir, &["config", "user.name", "Test User"]);
    git(dir, &["config", "user.email", "test@example.com"]);
}

/// A clone with `main` checked out, one commit behind its remote.
/// Returns (clone, old tip, remote tip).
fn clone_behind_remote(root: &TempDir) -> (PathBuf, String, String) {
    let upstream = root.path().join("upstream");
    GitService::new()
        .initialize_repo_with_main_branch(&upstream)
        .unwrap();
    configure_user(&upstream);
    let old = commit(&upstream, "old.txt");
    git(root.path(), &["clone", "upstream", "clone"]);
    let clone = root.path().join("clone");
    configure_user(&clone);
    let new = commit(&upstream, "new.txt");
    (clone, old, new)
}

#[test]
fn a_checked_out_branch_is_not_moved() {
    let root = TempDir::new().unwrap();
    let (repo, old, new) = clone_behind_remote(&root);

    let base = GitService::new().fetch_and_update_target_branch(&repo, "main");

    assert_eq!(base, "origin/main");
    assert_eq!(git(&repo, &["rev-parse", &base]), new);
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), old);
    assert_eq!(git(&repo, &["status", "--porcelain"]), "");
}

#[test]
fn a_branch_checked_out_nowhere_is_fast_forwarded() {
    let root = TempDir::new().unwrap();
    let (repo, _, new) = clone_behind_remote(&root);
    git(&repo, &["switch", "-c", "other"]);

    let base = GitService::new().fetch_and_update_target_branch(&repo, "main");

    assert_eq!(base, "main");
    assert_eq!(git(&repo, &["rev-parse", "main"]), new);
}

#[test]
fn upstream_commits_are_not_changes_of_the_workspace() {
    let root = TempDir::new().unwrap();
    let (repo, _, new) = clone_behind_remote(&root);
    let service = GitService::new();
    let base = service.fetch_and_update_target_branch(&repo, "main");
    service.create_branch(&repo, "task", &base).unwrap();
    let worktree = root.path().join("task");
    git(
        &repo,
        &["worktree", "add", worktree.to_str().unwrap(), "task"],
    );
    commit(&worktree, "mine.txt");

    let fork = service.get_base_commit(&repo, "task", "main").unwrap();
    assert_eq!(fork.as_oid().to_string(), new);

    // Merging into the stale local base would squash `new.txt` in as well.
    assert!(
        service
            .merge_changes(&repo, &worktree, "task", "main", "merge")
            .is_err()
    );
    git(&repo, &["merge", "--ff-only", "origin/main"]);
    service
        .merge_changes(&repo, &worktree, "task", "main", "merge")
        .unwrap();
}
