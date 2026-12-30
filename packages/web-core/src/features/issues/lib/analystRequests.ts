import type { WorkerTask } from '@/features/sprint/types';

/** Source of a request made straight to the Analyst, without Fluke. */
export const DESK_SOURCE = 'desk';

const TITLE_MAX = 80;
const DONE_VISIBLE_MS = 24 * 60 * 60 * 1000;

/** Task title from the request text: its first line, cut to fit. */
export function requestTitle(text: string): string {
  const line = text.trim().split('\n')[0].trim();
  return line.length <= TITLE_MAX
    ? line
    : `${line.slice(0, TITLE_MAX - 1).trimEnd()}…`;
}

/**
 * Direct requests worth showing above the issues, newest first: whatever is
 * unfinished or failed stays, a finished one leaves a day
 * after it was sent.
 */
export function visibleRequests(
  tasks: WorkerTask[],
  repoId: string,
  now: number
): WorkerTask[] {
  return tasks
    .filter(
      (task) =>
        task.source === DESK_SOURCE &&
        task.repo_id === repoId &&
        (task.status !== 'done' ||
          now - new Date(task.created_at).getTime() < DONE_VISIBLE_MS)
    )
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
}
