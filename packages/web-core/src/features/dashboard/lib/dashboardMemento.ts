// #854 — estado del Dashboard que no vive en la URL: scroll de la página y
// panel elegido localmente. Funciones puras; el hook las conecta en la página.
import type { NavigationMemento } from '@/shared/hooks/useNavigationMemento';
import { clampScroll } from '@/shared/lib/restoreScroll';

export const DASHBOARD_MEMENTO_KEY = 'dashboard';

export interface DashboardMementoState {
  scrollTop: number;
  panel?: string;
}

export function captureDashboardMemento(
  state: DashboardMementoState
): NavigationMemento {
  const m: NavigationMemento = { scrollTop: state.scrollTop };
  if (state.panel !== undefined) m.panel = state.panel;
  return m;
}

/** Devuelve lo que hay que restaurar o null si el memento no sirve. */
export function resolveDashboardMemento(
  memento: NavigationMemento,
  current: { maxScrollTop: number }
): DashboardMementoState | null {
  if (typeof memento.scrollTop !== 'number') return null;
  const result: DashboardMementoState = {
    scrollTop: clampScroll(memento.scrollTop, current.maxScrollTop),
  };
  if (typeof memento.panel === 'string') result.panel = memento.panel;
  return result;
}
