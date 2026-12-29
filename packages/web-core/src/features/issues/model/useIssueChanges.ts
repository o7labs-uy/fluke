import { useMutation, useQueryClient } from '@tanstack/react-query';
import { issuePhasesApi } from '@/shared/lib/api';
import { workersKeys } from '@/features/workers/model/workersKeys';

export type IssueChangeAction =
  | { type: 'request'; items: string[] }
  | { type: 'stop' }
  | { type: 'review' };

/** What the user does with their own changes on an issue ("Pedir cambios"). */
export function useIssueChanges(repoId: string, issueNumber: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: IssueChangeAction) =>
      action.type === 'request'
        ? issuePhasesApi.requestChanges(repoId, issueNumber, {
            items: action.items,
          })
        : action.type === 'stop'
          ? issuePhasesApi.stopChanges(repoId, issueNumber)
          : issuePhasesApi.reviewChanges(repoId, issueNumber),
    onSettled: async () => {
      void queryClient.invalidateQueries({ queryKey: workersKeys.all });
      await queryClient.invalidateQueries({
        queryKey: ['issue-plan', repoId, issueNumber],
      });
    },
  });
}
