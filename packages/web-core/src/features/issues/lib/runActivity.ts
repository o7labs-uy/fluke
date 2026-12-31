/** What the user just asked of a milestone run, while the server answers. */
export type RunActionKind = 'starting' | 'pausing' | 'resetting';

export interface RunAction {
  kind: RunActionKind;
  milestones: string[];
  status: 'idle' | 'pending' | 'success' | 'error';
  error?: string;
  submittedAt: number;
}

export interface RunActivity {
  /** Action in flight, by milestone. */
  pending: ReadonlyMap<string, RunActionKind>;
  /** Latest failure, unless the user already acted on that milestone again. */
  failure?: RunAction;
}

/** `actions` in the order they were sent. */
export function runActivity(actions: RunAction[]): RunActivity {
  const pending = new Map<string, RunActionKind>();
  let failure: RunAction | undefined;
  for (const action of actions) {
    if (action.milestones.some((m) => failure?.milestones.includes(m))) {
      failure = undefined;
    }
    if (action.status === 'error') failure = action;
    if (action.status === 'pending') {
      for (const m of action.milestones) pending.set(m, action.kind);
    }
  }
  return { pending, failure };
}
