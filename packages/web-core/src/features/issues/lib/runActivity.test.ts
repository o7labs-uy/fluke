import { describe, expect, it } from 'vitest';
import { runActivity, type RunAction } from './runActivity';

const action = (over: Partial<RunAction>): RunAction => ({
  kind: 'starting',
  milestones: ['A'],
  status: 'pending',
  submittedAt: 0,
  ...over,
});

describe('runActivity', () => {
  it('marks every milestone of a "run all" as pending', () => {
    const { pending } = runActivity([action({ milestones: ['A', 'B'] })]);
    expect([...pending]).toEqual([
      ['A', 'starting'],
      ['B', 'starting'],
    ]);
  });

  it('keeps nothing once the server confirms', () => {
    const { pending, failure } = runActivity([action({ status: 'success' })]);
    expect(pending.size).toBe(0);
    expect(failure).toBeUndefined();
  });

  it('reports a failure until the user acts on that milestone again', () => {
    const failed = action({ status: 'error', error: 'boom' });
    const other = action({ milestones: ['B'], status: 'success' });
    expect(runActivity([failed, other]).failure).toBe(failed);
    expect(runActivity([failed, action({})]).failure).toBeUndefined();
  });
});
