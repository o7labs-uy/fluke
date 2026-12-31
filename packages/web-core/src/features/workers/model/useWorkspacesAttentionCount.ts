import { useMemo } from 'react';
import { needsAttention } from '@vibe/ui/components/WorkspacesSidebarFlat';
import { useWorkspaceContext } from '@/shared/hooks/useWorkspaceContext';
import { useAllWorkerTasks } from '@/features/sprint/model/useWorkers';
import { useWorkers } from './useWorkers';
import { useWorkerTaskIndex, withWorkerTaskInfo } from './workerTaskInfo';

/** Size of the "Needs attention" section of the workspaces list, unfiltered. */
export function useWorkspacesAttentionCount(): number {
  const { activeWorkspaces } = useWorkspaceContext();
  const { data: workers } = useWorkers();
  const { tasks } = useAllWorkerTasks(workers);
  const index = useWorkerTaskIndex(workers, tasks);
  return useMemo(
    () =>
      withWorkerTaskInfo(activeWorkspaces, index).filter(needsAttention).length,
    [activeWorkspaces, index]
  );
}
