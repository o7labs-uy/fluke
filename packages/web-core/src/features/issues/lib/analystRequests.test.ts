import { describe, expect, it } from 'vitest';
import type { WorkerTask } from '@/features/sprint/types';
import { requestTitle, visibleRequests } from './analystRequests';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const task = (id: string, over: Partial<Record<keyof WorkerTask, unknown>>) =>
  ({
    id,
    repo_id: 'r1',
    source: 'desk',
    status: 'queued',
    created_at: '2026-12-30T10:00:00Z',
    ...over,
  }) as unknown as WorkerTask;

describe('requestTitle', () => {
  it('uses the first line and cuts long ones', () => {
    expect(requestTitle('\n Exportar a CSV \nmás detalle')).toBe(
      'Exportar a CSV'
    );
    expect(requestTitle('a'.repeat(200))).toHaveLength(80);
  });
});

describe('visibleRequests', () => {
  it('keeps only direct requests of the repo, newest first', () => {
    const tasks = [
      task('old', { created_at: '2026-12-29T10:00:00Z' }),
      task('mission', { source: 'mission' }),
      task('other-repo', { repo_id: 'r2' }),
      task('new', {}),
    ];
    expect(visibleRequests(tasks, 'r1', NOW).map((t) => t.id)).toEqual([
      'new',
      'old',
    ]);
  });

  it('drops finished ones after a day but keeps failures', () => {
    const old = '2026-12-20T10:00:00Z';
    const tasks = [
      task('done-old', { status: 'done', created_at: old }),
      task('done-new', { status: 'done' }),
      task('failed-old', { status: 'failed', created_at: old }),
    ];
    expect(visibleRequests(tasks, 'r1', NOW).map((t) => t.id)).toEqual([
      'done-new',
      'failed-old',
    ]);
  });
});
