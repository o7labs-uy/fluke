import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, workersApi } from '@/shared/lib/api';
import { workersKeys } from '@/features/workers/model/workersKeys';
import type { WorkerTask } from '@/features/sprint/types';
import { DESK_SOURCE, requestTitle } from '../lib/analystRequests';

/** Sends a request to the Analyst's queue and starts it if there is a slot. */
export function useSendAnalystRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      analystId,
      repoId,
      text,
      attachmentIds,
    }: {
      analystId: string;
      repoId: string;
      text: string;
      attachmentIds: string[];
    }) => {
      await workersApi.createTask(analystId, {
        repo_id: repoId,
        title: requestTitle(text),
        prompt: text.trim(),
        source: DESK_SOURCE,
        attachment_ids: attachmentIds,
      });
      try {
        await workersApi.startNext(analystId);
      } catch (e) {
        // No free slot, or it could not start: the request is already queued
        // and its row shows it.
        if (!(e instanceof ApiError)) throw e;
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: workersKeys.all }),
  });
}

/** Retries a failed request, or takes one away (stopping it if it runs). */
export function useAnalystRequestActions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      task,
      action,
    }: {
      task: WorkerTask;
      action: 'retry' | 'remove';
    }) => {
      if (action === 'retry') {
        await workersApi.updateTask(task.worker_id, task.id, {
          status: 'queued',
        });
      } else if (
        task.status === 'in_progress' ||
        task.status === 'waiting_user'
      ) {
        await workersApi.cancelTask(task.worker_id, task.id);
      } else {
        await workersApi.deleteTask(task.worker_id, task.id);
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: workersKeys.all }),
  });
}
