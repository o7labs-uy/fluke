import type { MissionSummary } from 'shared/types';

/**
 * Missions belong to a repo: Fluke's views list the selected one's, plus its
 * general conversation (global) and any mission left without a repo, which
 * would otherwise be unreachable. No repo selected yet: nothing to scope by.
 */
export function missionsOfRepo(
  missions: MissionSummary[],
  repoId: string | undefined
): MissionSummary[] {
  if (!repoId) return missions;
  return missions.filter(
    (m) => m.is_guard || !m.mission.repo_id || m.mission.repo_id === repoId
  );
}
