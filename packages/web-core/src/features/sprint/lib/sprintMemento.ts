// #854 — scroll del tablero Kanban: horizontal del tablero y vertical de cada
// columna (cada una scrollea sola). Los filtros ya viven en la URL.
import type { NavigationMemento } from '@/shared/hooks/useNavigationMemento';
import { sanitizeScroll } from '@/shared/lib/restoreScroll';

export const SPRINT_MEMENTO_KEY = 'sprint';

export interface SprintMementoState {
  scrollLeft: number;
  /** scrollTop por clave estable de columna (backlog, queued, ...). */
  columns: Record<string, number>;
}

export function captureSprintMemento(
  state: SprintMementoState
): NavigationMemento {
  return { scrollLeft: state.scrollLeft, columns: { ...state.columns } };
}

/**
 * Valida el memento sin recortar contra el tamaño actual: restoreScroll recorta
 * en cada intento mientras el contenido termina de crecer.
 */
export function resolveSprintMemento(
  memento: NavigationMemento
): SprintMementoState | null {
  const left = memento.scrollLeft;
  const raw = memento.columns;
  const columns: Record<string, number> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'number') columns[key] = sanitizeScroll(value);
    }
  }
  if (typeof left !== 'number' && Object.keys(columns).length === 0) {
    return null;
  }
  return {
    scrollLeft: typeof left === 'number' ? sanitizeScroll(left) : 0,
    columns,
  };
}
