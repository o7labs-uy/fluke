// #854 — scroll del tablero Kanban. Los filtros ya viven en la URL.
import type { NavigationMemento } from '@/shared/hooks/useNavigationMemento';
import { clampScroll } from '@/shared/lib/restoreScroll';

export const SPRINT_MEMENTO_KEY = 'sprint';

export interface SprintMementoState {
  scrollTop: number;
  scrollLeft: number;
}

export function captureSprintMemento(
  state: SprintMementoState
): NavigationMemento {
  return { scrollTop: state.scrollTop, scrollLeft: state.scrollLeft };
}

export function resolveSprintMemento(
  memento: NavigationMemento,
  bounds: { maxScrollTop: number; maxScrollLeft: number }
): SprintMementoState | null {
  const top = memento.scrollTop;
  const left = memento.scrollLeft;
  if (typeof top !== 'number' && typeof left !== 'number') return null;
  return {
    scrollTop: clampScroll(
      typeof top === 'number' ? top : 0,
      bounds.maxScrollTop
    ),
    scrollLeft: clampScroll(
      typeof left === 'number' ? left : 0,
      bounds.maxScrollLeft
    ),
  };
}
