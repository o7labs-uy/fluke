import { describe, expect, it } from 'vitest';
import type { MissionSummary } from 'shared/types';
import { missionsOfRepo } from './repoMissions';

const mission = (id: string, repo_id: string | null, is_guard = false) =>
  ({ mission: { id, repo_id }, is_guard }) as MissionSummary;

describe('missionsOfRepo', () => {
  const all = [
    mission('general', 'b', true),
    mission('in-a', 'a'),
    mission('in-b', 'b'),
    mission('no-repo', null),
  ];
  const ids = (repoId?: string) =>
    missionsOfRepo(all, repoId).map((m) => m.mission.id);

  it('lists only the selected repo, the general chat and orphans', () => {
    expect(ids('a')).toEqual(['general', 'in-a', 'no-repo']);
    expect(ids('b')).toEqual(['general', 'in-b', 'no-repo']);
  });

  it('does not hide anything before a repo is known', () => {
    expect(ids()).toHaveLength(4);
  });
});
