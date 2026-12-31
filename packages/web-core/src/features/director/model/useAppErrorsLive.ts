import { useEffect } from 'react';
import { create } from 'zustand';
import { makeLocalApiRequest } from '@/shared/lib/localApiTransport';
import { getCurrentHostId, useHostId } from '@/shared/providers/HostIdProvider';
import { type AppErrorNotice, useDirectorStore } from './useDirectorStore';

type AppErrorsState = Pick<
  ReturnType<typeof useDirectorStore.getState>,
  | 'appErrors'
  | 'ignoredErrors'
  | 'errorSession'
  | 'setAppErrors'
  | 'ignoreAppError'
  | 'bugReports'
  | 'setBugReport'
>;

/** Whether the app shell is mounted and already showing the notices. */
export const useErrorShellStore = create(() => ({ mounted: false }));

// Local UI notices survive remote navigation and the crash fallback mounting.
export const useLocalAppErrorsStore = create<AppErrorsState>((set) => ({
  appErrors: [],
  ignoredErrors: [],
  errorSession: null,
  bugReports: {},
  setBugReport: (fingerprint, state) =>
    set((s) => ({ bugReports: { ...s.bugReports, [fingerprint]: state } })),
  setAppErrors: (errorSession, appErrors) =>
    set((s) => ({
      errorSession,
      appErrors,
      ignoredErrors: s.errorSession === errorSession ? s.ignoredErrors : [],
      bugReports: s.errorSession === errorSession ? s.bugReports : {},
    })),
  ignoreAppError: (fingerprint) =>
    set((s) => ({
      ignoredErrors: [...new Set([...s.ignoredErrors, fingerprint])],
    })),
}));

/** 'local' is this installation (UI errors); 'current' is the selected host. */
export type AppErrorScope = 'current' | 'local';

export const appErrorsStore = (scope: AppErrorScope) =>
  scope === 'local' ? useLocalAppErrorsStore : useDirectorStore;

/** Poll finite snapshots: relay signing and WebRTC buffer whole responses,
 * so an infinite SSE body would never reach their receiver. */
export function useAppErrorsLive(scope: AppErrorScope = 'current') {
  const selectedHostId = useHostId();
  const hostId = scope === 'local' ? null : selectedHostId;
  const store = appErrorsStore(scope);
  useEffect(() => {
    if (scope === 'current')
      store.setState({
        appErrors: [],
        ignoredErrors: [],
        bugReports: {},
        errorSession: null,
      });
    // Local snapshots have their own subscription, even with a remote host.
    if (scope === 'current' && hostId === null) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const dismissalRetry = setInterval(() => {
      const { appErrors, ignoredErrors } = store.getState();
      for (const error of appErrors) {
        if (ignoredErrors.includes(error.fingerprint))
          void sendIgnore(error.fingerprint, hostId, controller.signal);
      }
    }, 2_000);
    const poll = async () => {
      try {
        await loadAppErrorsSnapshot(hostId, controller.signal, scope);
      } catch {
        // Transport failures are never reported by the reporter itself.
        // The next finite snapshot catches up from the session store.
      }
      if (!controller.signal.aborted)
        retry = setTimeout(() => void poll(), 1_000);
    };
    void poll();
    return () => {
      clearTimeout(retry);
      clearInterval(dismissalRetry);
      controller.abort();
    };
  }, [hostId, scope, store]);
}

export async function loadAppErrorsSnapshot(
  hostId: string | null,
  signal: AbortSignal,
  scope: AppErrorScope = 'current'
) {
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) request.abort();
  const timeout = setTimeout(abort, 4_000);
  try {
    const response = await makeLocalApiRequest('/api/app-errors', {
      headers: { Accept: 'application/json' },
      hostScope: 'explicit',
      hostId,
      signal: request.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('No error snapshot');
    const snapshot = (await response.json()) as {
      session_id: string;
      errors: AppErrorNotice[];
    };
    if (
      typeof snapshot?.session_id !== 'string' ||
      !Array.isArray(snapshot.errors) ||
      !snapshot.errors.every(
        (error) =>
          typeof error?.fingerprint === 'string' &&
          /^fp-[0-9a-f]{12}$/.test(error.fingerprint) &&
          typeof error.message === 'string' &&
          Number.isSafeInteger(error.count) &&
          error.count > 0 &&
          (error.issue === undefined ||
            (Number.isSafeInteger(error.issue?.number) &&
              typeof error.issue?.url === 'string'))
      )
    )
      throw new Error('Invalid error snapshot');
    if (!request.signal.aborted)
      appErrorsStore(scope)
        .getState()
        .setAppErrors(snapshot.session_id, snapshot.errors.slice(0, 50));
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

async function sendIgnore(
  fingerprint: string,
  hostId: string | null,
  signal?: AbortSignal
) {
  try {
    await makeLocalApiRequest(
      `/api/app-errors/${encodeURIComponent(fingerprint)}/ignore`,
      { method: 'POST', signal, hostScope: 'explicit', hostId }
    );
  } catch {
    // The local dismissal hides it immediately; the live hook retries delivery.
  }
}

/** Redacted title and body exactly as they would be published; sends nothing. */
export async function loadAppErrorReportPreview(
  fingerprint: string,
  scope: AppErrorScope = 'current'
): Promise<{ title: string; body: string } | null> {
  try {
    const screen = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const response = await makeLocalApiRequest(
      `/api/app-errors/${encodeURIComponent(fingerprint)}/report-preview?screen=${encodeURIComponent(screen)}`,
      {
        headers: { Accept: 'application/json' },
        hostScope: 'explicit',
        hostId: scope === 'local' ? null : getCurrentHostId(),
        cache: 'no-store',
      }
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { title?: string; body?: string };
    return typeof body.title === 'string' && typeof body.body === 'string'
      ? { title: body.title, body: body.body }
      : null;
  } catch {
    return null;
  }
}

/** Create a GitHub issue for the error. The backend is idempotent per
 * fingerprint, so a double click or retry returns the same issue. The notice
 * stays visible whatever happens; failures only set the card's state. */
export async function reportAppErrorAsBug(
  fingerprint: string,
  scope: AppErrorScope = 'current'
) {
  const { bugReports, setBugReport } = appErrorsStore(scope).getState();
  if (bugReports[fingerprint]?.status === 'sending') return;
  setBugReport(fingerprint, { status: 'sending' });
  try {
    const response = await makeLocalApiRequest(
      `/api/app-errors/${encodeURIComponent(fingerprint)}/report-bug`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screen: `${window.location.pathname}${window.location.search}${window.location.hash}`,
        }),
        hostScope: 'explicit',
        hostId: scope === 'local' ? null : getCurrentHostId(),
      }
    );
    const body = (await response.json().catch(() => null)) as {
      number?: number;
      url?: string;
      code?: string;
      detail?: string;
    } | null;
    if (response.ok && body && Number.isSafeInteger(body.number) && body.url) {
      setBugReport(fingerprint, {
        status: 'created',
        number: body.number as number,
        url: body.url,
      });
    } else {
      setBugReport(fingerprint, {
        status: 'failed',
        code: body?.code ?? 'unknown',
        detail: body?.detail ?? null,
      });
    }
  } catch {
    setBugReport(fingerprint, {
      status: 'failed',
      code: 'unknown',
      detail: null,
    });
  }
}

export function ignoreAppError(
  fingerprint: string,
  scope: AppErrorScope = 'current'
) {
  const store = appErrorsStore(scope);
  store.getState().ignoreAppError(fingerprint);
  void sendIgnore(fingerprint, scope === 'local' ? null : getCurrentHostId());
}
