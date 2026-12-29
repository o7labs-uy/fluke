import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useHostId } from '@/shared/providers/HostIdProvider';
import {
  type AppErrorNotice,
  useDirectorStore,
} from '../model/useDirectorStore';
import {
  type AppErrorScope,
  appErrorsStore,
  useAppErrorsLive,
  ignoreAppError,
  reportAppErrorAsBug,
  useErrorShellStore,
  useLocalAppErrorsStore,
} from '../model/useAppErrorsLive';

export function AppErrorNotifications() {
  useEffect(() => {
    useErrorShellStore.setState({ mounted: true });
    return () => useErrorShellStore.setState({ mounted: false });
  }, []);
  useAppErrorsLive();
  useAppErrorsLive('local');
  return <AppErrorBubbles />;
}

/** Crash fallback: keep polling local errors without the router/app providers.
 * When only a page crashed, the shell is still there and shows them itself. */
export function CrashAppErrorBubbles() {
  const shellMounted = useErrorShellStore((s) => s.mounted);
  return shellMounted ? null : <CrashNotifications />;
}

function CrashNotifications() {
  useAppErrorsLive('local');
  return <AppErrorBubbles localOnly />;
}

export function AppErrorBubbles({
  localOnly = false,
}: {
  localOnly?: boolean;
}) {
  const hostId = useHostId();
  const { t } = useTranslation('common');
  const errors = useDirectorStore((s) => s.appErrors);
  const ignored = useDirectorStore((s) => s.ignoredErrors);
  const localErrors = useLocalAppErrorsStore((s) => s.appErrors);
  const localIgnored = useLocalAppErrorsStore((s) => s.ignoredErrors);
  const visible = [
    ...localErrors
      .filter((error) => !localIgnored.includes(error.fingerprint))
      .map((error) => ({ ...error, scope: 'local' as const })),
    ...(localOnly || hostId === null
      ? []
      : errors
          .filter((error) => !ignored.includes(error.fingerprint))
          .map((error) => ({ ...error, scope: 'current' as const }))),
  ];
  if (!visible.length) return null;
  return createPortal(
    <div
      className="fixed bottom-[100px] right-7 z-[90] flex max-h-[calc(100vh-140px)] w-[320px] max-w-[calc(100vw-3.5rem)] flex-col gap-2 overflow-y-auto"
      aria-live="polite"
      aria-relevant="additions text"
    >
      {visible.map((error) => (
        <section
          key={`${error.scope}:${error.fingerprint}`}
          className={
            error.issue
              ? 'rounded-lg border border-border/40 bg-primary p-2'
              : 'rounded-lg border border-border/60 bg-primary p-3 shadow-overlay'
          }
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-label font-semibold text-high">
              {t(
                error.issue
                  ? 'director.appErrors.existing'
                  : 'director.appErrors.title'
              )}
            </p>
            <span className="shrink-0 font-mono text-label tabular-nums text-low">
              {t('director.appErrors.count', { count: error.count })}
            </span>
          </div>
          <p className="mt-2 break-words text-body text-normal">
            {error.message}
          </p>
          <AppErrorActions error={error} scope={error.scope} />
        </section>
      ))}
    </div>,
    document.body
  );
}

const REPORT_ERROR_CODES = [
  'auth',
  'forbidden',
  'not_found',
  'rejected',
  'rate_limited',
  'network',
  'gh_missing',
  'gone',
  'unexpected',
  'other',
];

const APP_ERROR_BUTTON =
  'min-h-8 rounded-md border border-border/60 px-3 text-label text-normal hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand disabled:opacity-60';

function AppErrorActions({
  error,
  scope,
}: {
  error: AppErrorNotice;
  scope: AppErrorScope;
}) {
  const { t } = useTranslation('common');
  const useStore = appErrorsStore(scope);
  const report = useStore((s) => s.bugReports[error.fingerprint]);
  const created =
    report?.status === 'created'
      ? report
      : error.issue
        ? { number: error.issue.number, url: error.issue.url }
        : null;
  const sending = report?.status === 'sending';
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => ignoreAppError(error.fingerprint, scope)}
          className={APP_ERROR_BUTTON}
        >
          {t('director.appErrors.ignore')}
        </button>
        {created ? (
          <a
            href={created.url}
            target="_blank"
            rel="noreferrer"
            className="text-label text-brand underline"
          >
            {t('director.appErrors.issue', { number: created.number })}
          </a>
        ) : (
          <button
            type="button"
            disabled={sending}
            onClick={() => void reportAppErrorAsBug(error.fingerprint, scope)}
            className={APP_ERROR_BUTTON}
          >
            {sending
              ? t('director.appErrors.reporting')
              : report?.status === 'failed'
                ? t('director.appErrors.retry')
                : t('director.appErrors.reportBug')}
          </button>
        )}
      </div>
      {report?.status === 'failed' && (
        <p role="alert" className="mt-2 break-words text-label text-error">
          {t(
            `director.appErrors.reportErrors.${REPORT_ERROR_CODES.includes(report.code) ? report.code : 'unknown'}`
          )}
          {report.code === 'other' && report.detail
            ? ` (${report.detail})`
            : null}
        </p>
      )}
    </div>
  );
}
