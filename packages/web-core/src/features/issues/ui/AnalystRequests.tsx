import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PenLine } from 'lucide-react';
import { Button } from '@vibe/ui/components/Button';
import { cn } from '@/shared/lib/utils';
import type { WorkerTask } from '@/features/sprint/types';
import { visibleRequests } from '@/features/issues/lib/analystRequests';
import { useAnalystRequestActions } from '@/features/issues/model/useAnalystRequests';
import { EmbeddedSessionChat } from './plan/EmbeddedSessionChat';

/**
 * Requests sent straight to the Analyst, above the issues they become. A row
 * opens the Analyst's session in place: that is where its questions are
 * answered.
 */

const STATUS_CLASS: Record<string, string> = {
  in_progress: 'text-md-primary',
  waiting_user: 'text-warning',
  done: 'text-success',
  failed: 'text-md-error',
};

const LINK =
  'text-xs font-medium text-normal hover:text-high hover:underline disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-md-primary';

export function AnalystRequests({
  repoId,
  tasks,
  onAsk,
}: {
  repoId: string;
  tasks: WorkerTask[];
  onAsk: () => void;
}) {
  const { t } = useTranslation('common');
  const [openId, setOpenId] = useState<string | null>(null);
  const act = useAnalystRequestActions();
  const requests = visibleRequests(tasks, repoId, Date.now());

  return (
    <section
      aria-label={t('issues.analyst.requests')}
      className="mx-4 mt-4 overflow-hidden rounded-[10px] border border-md-outline-variant bg-md-surface-container-low"
    >
      <div className="flex items-center gap-3 px-4 py-2.5">
        <h2 className="m-0 min-w-0 flex-1 text-[13px] font-semibold text-high">
          {t('issues.analyst.requests')}
        </h2>
        <Button size="sm" className="h-8 gap-1.5 text-sm" onClick={onAsk}>
          <PenLine className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('issues.analyst.title')}
        </Button>
      </div>
      {act.error && (
        <p role="alert" className="m-0 px-4 py-1 text-xs text-md-error">
          {act.error.message}
        </p>
      )}
      <ul className="m-0 list-none p-0">
        {requests.map((task) => {
          const waiting = task.status === 'waiting_user';
          const running = task.status === 'in_progress' || waiting;
          const open = openId === task.id && !!task.workspace_id;
          const error = task.failure_reason ?? task.ingest_error;
          return (
            <li key={task.id} className="border-t border-md-outline-variant">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate text-[13px] text-high">
                  {task.title}
                </span>
                <span
                  className={cn(
                    'text-xs font-medium',
                    STATUS_CLASS[task.status] ?? 'text-normal'
                  )}
                >
                  {t(`issues.analyst.status.${task.status}`)}
                </span>
                {task.workspace_id && (
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : task.id)}
                    className={cn(LINK, waiting && !open && 'text-warning')}
                  >
                    {open
                      ? t('issues.analyst.hide')
                      : waiting
                        ? t('issues.analyst.answer')
                        : t('issues.analyst.view')}
                  </button>
                )}
                {task.status === 'failed' && (
                  <button
                    type="button"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ task, action: 'retry' })}
                    className={LINK}
                  >
                    {t('issues.analyst.retry')}
                  </button>
                )}
                {task.status !== 'done' && (
                  <button
                    type="button"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ task, action: 'remove' })}
                    className={LINK}
                  >
                    {running
                      ? t('issues.analyst.stop')
                      : t('issues.analyst.remove')}
                  </button>
                )}
              </div>
              {error && (
                <p className="m-0 line-clamp-3 break-words px-4 pb-2.5 text-xs text-md-error">
                  {error}
                </p>
              )}
              {open && (
                <div className="flex h-[480px] min-h-0 flex-col border-t border-md-outline-variant">
                  <EmbeddedSessionChat
                    key={task.workspace_id!}
                    workspaceId={task.workspace_id!}
                    live={running}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
