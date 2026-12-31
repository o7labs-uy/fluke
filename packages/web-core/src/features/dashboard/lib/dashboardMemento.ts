// #854 — estado del Dashboard que no vive en la URL: scroll de la página.
// Funciones puras; la página las conecta con usePendingMemento.
import type { NavigationMemento } from '@/shared/hooks/useNavigationMemento';
import { sanitizeScroll } from '@/shared/lib/restoreScroll';

export const DASHBOARD_MEMENTO_KEY = 'dashboard';

export interface DashboardMementoState {
  scrollTop: number;
}

export function captureDashboardMemento(
  state: DashboardMementoState
): NavigationMemento {
  return { scrollTop: state.scrollTop };
}

/**
 * Devuelve lo que hay que restaurar o null si el memento no sirve. No recorta
 * contra la altura actual: el contenido puede seguir creciendo y restoreScroll
 * recorta en cada intento.
 */
export function resolveDashboardMemento(
  memento: NavigationMemento
): DashboardMementoState | null {
  if (typeof memento.scrollTop !== 'number') return null;
  return { scrollTop: sanitizeScroll(memento.scrollTop) };
}
