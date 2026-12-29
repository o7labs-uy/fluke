import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { IssueChanges, IssuePlanResponse } from 'shared/types';
import { cn } from '@/shared/lib/utils';
import { useReview } from '@/shared/hooks/useReview';
import { mergeGateState } from '@/features/issues/lib/mergeGate';
import { useIssueChanges } from '@/features/issues/model/useIssueChanges';
import { useMergePullRequest } from '@/features/issues/model/useMergePullRequest';
import { MergePrConfirmDialog } from '../merge/MergePrConfirmDialog';
import { UnreviewedMergeDialog } from '../merge/UnreviewedMergeDialog';

/**
 * "Pedir cambios" on the issue page: where the PR stands, the composer and
 * the rounds. Mockup: design/mockups/fluke-v2/pedir-cambios.html.
 */

const BUTTON =
  'inline-flex h-8 items-center whitespace-nowrap rounded-md border px-3 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-md-primary disabled:cursor-not-allowed disabled:opacity-40';
const SECONDARY =
  'border-md-outline-variant bg-md-surface-container text-high hover:border-md-on-surface-variant';
const PRIMARY =
  'border-md-primary bg-md-primary font-semibold text-md-on-primary hover:opacity-90';
const LINK = 'text-[12.5px] text-normal underline hover:text-high';
const CARD =
  'grid min-w-0 content-start gap-3 rounded-[10px] border border-md-outline-variant bg-md-surface-container-low px-4 py-3.5';

const TONE = {
  ok: { box: 'border-success/70 bg-success/10', dot: 'bg-success' },
  busy: { box: 'border-md-primary bg-md-primary/10', dot: 'bg-md-primary' },
  warn: { box: 'border-warning/70 bg-warning/10', dot: 'bg-warning' },
};

const ITEM_CLASS: Record<string, string> = {
  running: 'text-md-primary',
  done: 'text-success',
};

/** Latest round the user asked for. */
const lastRound = (changes: IssueChanges) => changes.rounds[0]?.round ?? 1;

export function IssuePrBar({
  repoId,
  issueNumber,
  title,
  plan,
  changes,
  onOpenSession,
  onNewIssue,
  newIssuePending,
}: {
  repoId: string;
  issueNumber: number;
  title: string;
  plan: IssuePlanResponse;
  changes: IssueChanges;
  onOpenSession: (phaseKey: string) => void;
  onNewIssue: () => void;
  newIssuePending: boolean;
}) {
  const { t } = useTranslation('common');
  const act = useIssueChanges(repoId, issueNumber);
  const prNumber = plan.pr_number ?? 0;
  const merge = useMergePullRequest(repoId, prNumber);
  const gate = mergeGateState(changes.mergeable, changes.ci_status);
  const round = lastRound(changes);
  const busy = act.isPending || merge.isPending || merge.isSuccess;

  const onMerge = async () => {
    if (changes.state === 'unreviewed') {
      const choice = await UnreviewedMergeDialog.show({
        commits: changes.commits,
        round,
      });
      if (choice === 'merge') merge.mutate(true);
      if (choice === 'review') act.mutate({ type: 'review' });
      return;
    }
    const confirmed = await MergePrConfirmDialog.show({
      prNumber,
      prUrl: plan.pr_url,
      title,
      gate,
    });
    if (confirmed) merge.mutate();
  };

  const mergeButton = (primary: boolean) => (
    <button
      type="button"
      disabled={busy || !!gate.block}
      onClick={() => void onMerge()}
      className={cn(BUTTON, primary ? PRIMARY : SECONDARY)}
    >
      {merge.isPending
        ? t('mergePr.merging')
        : primary
          ? t('mergePr.action')
          : t('issues.plan.asked.mergeAsk')}
    </button>
  );
  const sessionPhase = [...plan.phases]
    .reverse()
    .find((p) => p.state === 'active' && p.workspace_id);
  const sessionButton = sessionPhase && (
    <button
      type="button"
      onClick={() =>
        onOpenSession(`${sessionPhase.kind}-${sessionPhase.round}`)
      }
      className={cn(BUTTON, SECONDARY)}
    >
      {t('issues.plan.asked.viewSession')}
    </button>
  );

  let tone: keyof typeof TONE = 'busy';
  let head = '';
  let sub = '';
  let actions: ReactNode = null;
  switch (merge.isSuccess ? 'merged' : changes.state) {
    case 'merged':
      tone = 'ok';
      head = t('issues.plan.asked.merged');
      sub = t('issues.plan.asked.mergedSub');
      actions = (
        <button
          type="button"
          disabled={newIssuePending}
          onClick={onNewIssue}
          className={cn(BUTTON, SECONDARY)}
        >
          {t('issues.plan.asked.newIssue')}
        </button>
      );
      break;
    case 'approved':
      tone = 'ok';
      head = t('issues.plan.asked.approved');
      sub = changes.rounds.length
        ? t('issues.plan.asked.approvedRound', { round })
        : t('issues.plan.asked.approvedSub');
      actions = mergeButton(true);
      break;
    case 'working':
      head = t('issues.plan.asked.working');
      sub = t('issues.plan.asked.workingSub', { round });
      actions = (
        <>
          {sessionButton}
          <button
            type="button"
            disabled={busy}
            onClick={() => act.mutate({ type: 'stop' })}
            className={cn(BUTTON, SECONDARY)}
          >
            {t('issues.plan.asked.stop')}
          </button>
        </>
      );
      break;
    case 'unreviewed':
      tone = 'warn';
      head = t('issues.plan.asked.unreviewed', { count: changes.commits });
      sub = t('issues.plan.asked.unreviewedSub');
      actions = (
        <>
          {changes.approved && mergeButton(false)}
          <button
            type="button"
            disabled={busy}
            onClick={() => act.mutate({ type: 'review' })}
            className={cn(BUTTON, PRIMARY)}
          >
            {t('issues.plan.asked.ready')}
          </button>
        </>
      );
      break;
    case 'reviewing':
      head = t('issues.plan.asked.reviewing');
      sub = t('issues.plan.asked.reviewingSub', { round });
      actions = sessionButton;
      break;
    default:
      head = t('issues.plan.asked.inReview');
      sub = t('issues.plan.asked.inReviewSub');
      actions = sessionButton;
  }
  const canMerge =
    changes.state === 'approved' ||
    (changes.state === 'unreviewed' && changes.approved);
  if (canMerge && gate.block) {
    tone = 'warn';
    sub =
      gate.block === 'both'
        ? t('mergePr.blocked.both')
        : gate.block === 'conflicts'
          ? t('mergePr.blocked.conflicts')
          : t('mergePr.blocked.ciFailing');
  }
  const error = act.error ?? merge.error;

  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-[10px] border px-3.5 py-3',
        TONE[tone].box
      )}
    >
      <i
        aria-hidden
        className={cn(
          'size-2.5 flex-none rounded-full',
          TONE[tone].dot,
          tone === 'busy' && 'animate-pulse motion-reduce:animate-none'
        )}
      />
      <div className="grid min-w-0 flex-[1_1_300px] gap-0.5">
        <b className="text-sm font-semibold text-high">{head}</b>
        <span className="text-[12.5px] text-normal">{sub}</span>
        {error && (
          <span role="alert" className="text-[12.5px] text-md-error">
            {error.message}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5">{actions}</div>
    </div>
  );
}

export function RequestChanges({
  repoId,
  issueNumber,
  changes,
  draft,
  onDraft,
  onOpenCode,
}: {
  repoId: string;
  issueNumber: number;
  changes: IssueChanges;
  draft: string;
  onDraft: (text: string) => void;
  onOpenCode: () => void;
}) {
  const { t } = useTranslation('common');
  const { comments, deleteComment, clearComments } = useReview();
  const act = useIssueChanges(repoId, issueNumber);
  const items = [
    ...draft
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    // One line each: the phase lists them as a list.
    ...comments.map(
      (c) =>
        `${c.filePath}:${c.lineNumber} ${c.text.trim().replace(/\s*\n\s*/g, ' ')}`
    ),
  ];
  const send = () =>
    act.mutate(
      { type: 'request', items },
      {
        onSuccess: () => {
          onDraft('');
          clearComments();
        },
      }
    );
  const hint =
    changes.state === 'working'
      ? t('issues.plan.asked.hintWorking')
      : changes.state === 'reviewing' || changes.state === 'in_review'
        ? t('issues.plan.asked.hintReviewing')
        : t('issues.plan.asked.hint');

  return (
    <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {changes.can_request && (
        <section className={CARD}>
          <h2 className="m-0 text-[15px] font-semibold text-high">
            {t('issues.plan.asked.title')}
          </h2>
          <p className="m-0 text-[12.5px] text-normal">{hint}</p>
          <textarea
            rows={4}
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            aria-label={t('issues.plan.asked.title')}
            placeholder={t('issues.plan.asked.placeholder')}
            className="w-full resize-y rounded-lg border border-md-outline-variant bg-md-surface-container-lowest px-3 py-2.5 text-sm text-high placeholder:text-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-md-primary"
          />
          {comments.length > 0 && (
            <ul className="m-0 grid list-none gap-1.5 p-0">
              {comments.map((c) => (
                <li
                  key={c.id}
                  className="flex items-start gap-2.5 rounded-lg border border-md-outline-variant bg-md-surface-container-lowest px-2.5 py-2 text-[13px] text-high"
                >
                  <div className="min-w-0 flex-1 break-words">
                    <code className="block font-mono text-xs text-normal">
                      {c.filePath}:{c.lineNumber}
                    </code>
                    {c.text}
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteComment(c.id)}
                    className={LINK}
                  >
                    {t('issues.plan.asked.remove')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {act.error && (
            <p role="alert" className="m-0 text-[12.5px] text-md-error">
              {act.error.message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" onClick={onOpenCode} className={LINK}>
              {t('issues.plan.asked.commentCode')}
            </button>
            <span className="flex-1" />
            <button
              type="button"
              disabled={items.length === 0 || act.isPending}
              onClick={send}
              className={cn(BUTTON, SECONDARY)}
            >
              {changes.state === 'working'
                ? t('issues.plan.asked.queue')
                : t('issues.plan.asked.send')}
            </button>
          </div>
        </section>
      )}
      <section className={CARD}>
        <h2 className="m-0 text-[15px] font-semibold text-high">
          {t('issues.plan.asked.rounds')}
        </h2>
        {changes.rounds.map((r) => (
          <div
            key={r.round}
            className="grid gap-2 border-b border-md-outline-variant pb-3"
          >
            <b className="text-sm font-semibold text-high">
              {t('issues.plan.asked.roundYours', { round: r.round })}
            </b>
            <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px] text-high">
              {r.items.map((item, i) => (
                <li key={i} className="grid grid-cols-[62px_1fr] gap-2">
                  <span
                    className={cn(
                      'font-mono text-[11px] leading-5',
                      ITEM_CLASS[item.state] ?? 'text-normal'
                    )}
                  >
                    {t(`issues.plan.asked.item.${item.state}`)}
                  </span>
                  <span className="min-w-0 break-words">{item.text}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <b className="text-sm font-semibold text-high">
          {t('issues.plan.asked.roundInitial')}
        </b>
      </section>
    </div>
  );
}
