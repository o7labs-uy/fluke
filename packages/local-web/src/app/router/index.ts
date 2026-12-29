import { createElement, Fragment } from 'react';
import {
  createRouter,
  ErrorComponent,
  Navigate,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { CrashAppErrorBubbles } from '@/features/director/ui/AppErrorBubbles';
import { reportAppError } from '@/shared/lib/appErrorReporter';
import { routeTree } from '@web/routeTree.gen';

// Route guard: unknown (or no longer existing) URLs land on the dashboard
// instead of a broken page.
function NotFoundRedirect() {
  return createElement(Navigate, { to: '/dashboard', replace: true });
}

// The router catches render errors before the app's boundary sees them.
function RouteCrash({ error }: ErrorComponentProps) {
  return createElement(
    Fragment,
    null,
    createElement(ErrorComponent, { error }),
    createElement(CrashAppErrorBubbles)
  );
}

export const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteCrash,
  defaultOnCatch: (error, { componentStack }) => {
    void reportAppError(error, { componentStack });
  },
  defaultNotFoundComponent: NotFoundRedirect,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
