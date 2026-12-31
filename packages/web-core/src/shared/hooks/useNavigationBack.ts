// #852 — flecha de back del shell: pop de la pila de navegación, o padre de la
// sección si no hay llamador (link directo, recarga, pop fallido).
import { useCallback } from 'react';
import { useRouter } from '@tanstack/react-router';
import { useAppNavigation } from '@/shared/hooks/useAppNavigation';
import { useCurrentAppDestination } from '@/shared/hooks/useCurrentAppDestination';
import { useNavigationStackStore } from '@/shared/stores/useNavigationStackStore';
import {
  getParentDestination,
  isSecondaryDestination,
} from '@/shared/lib/navigation/destinationKind';
import type {
  AppDestination,
  AppNavigation,
} from '@/shared/lib/routes/appNavigation';

function goToParent(nav: AppNavigation, parent: AppDestination): boolean {
  const transition = { replace: true };
  switch (parent.kind) {
    case 'issues':
      nav.goToIssues(parent.repoId, transition);
      return true;
    case 'workspace':
      nav.goToWorkspace(parent.workspaceId, transition);
      return true;
    case 'dashboard':
      nav.goToDashboard(transition);
      return true;
    default:
      return false;
  }
}

export function useNavigationBack() {
  const router = useRouter();
  const appNavigation = useAppNavigation();
  const destination = useCurrentAppDestination();
  const canGoBack = isSecondaryDestination(destination);

  const goBack = useCallback(
    (defaultFallback?: () => void) => {
      const store = useNavigationStackStore.getState();
      const hostId =
        destination && 'hostId' in destination
          ? (destination.hostId ?? null)
          : null;
      const entry = store.popCaller({ hostId });
      if (entry) {
        try {
          if (entry.key && entry.memento) {
            store.setPendingRestore({ key: entry.key, memento: entry.memento });
          }
          router.history.push(entry.path);
          return;
        } catch {
          // El router rechazó la navegación: no se pierde el llamador.
          store.setPendingRestore(null);
          store.pushCaller(entry);
        }
      }
      const parent = getParentDestination(destination);
      if (parent && goToParent(appNavigation, parent)) return;
      defaultFallback?.();
    },
    [appNavigation, destination, router]
  );

  return { canGoBack, goBack };
}
