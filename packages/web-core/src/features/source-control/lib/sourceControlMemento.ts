// #854 — estado de Source control que no vive en la URL: rama, pestaña,
// commit, tabs de diff, ramas ocultas y scroll del grafo.
import type { NavigationMemento } from '@/shared/hooks/useNavigationMemento';

export const SOURCE_CONTROL_MEMENTO_KEY = 'source-control';

export interface DiffTabMemento {
  oid: string;
  path: string;
}

export interface SourceControlMementoState {
  repoId: string | null;
  selectedId: string | null;
  mainTab: string;
  selectedCommit: { oid: string; branches: string[] } | null;
  diffTabs: DiffTabMemento[];
  hiddenBranches: string[];
  graphScrollTop: number;
}

export interface ResolvedSourceControlMemento {
  selectedId: string | null;
  mainTab: string;
  selectedCommit: { oid: string; branches: string[] } | null;
  diffTabs: DiffTabMemento[];
  hiddenBranches: string[];
  graphScrollTop: number;
}

export function captureSourceControlMemento(
  state: SourceControlMementoState
): NavigationMemento {
  return { ...state };
}

const isString = (v: unknown): v is string => typeof v === 'string';

export function resolveSourceControlMemento(
  memento: NavigationMemento,
  current: {
    repoId: string | null;
    branchIds: string[];
    isDiffTabAvailable?: (tab: DiffTabMemento) => boolean;
  }
): ResolvedSourceControlMemento | null {
  if (!isString(memento.repoId) || memento.repoId !== current.repoId) {
    return null;
  }

  const rawTabs = Array.isArray(memento.diffTabs) ? memento.diffTabs : [];
  const diffTabs: DiffTabMemento[] = [];
  for (const raw of rawTabs) {
    if (!raw || typeof raw !== 'object') continue;
    const { oid, path } = raw as Record<string, unknown>;
    if (!isString(oid) || !isString(path)) continue;
    const tab = { oid, path };
    if (current.isDiffTabAvailable && !current.isDiffTabAvailable(tab)) {
      continue;
    }
    diffTabs.push(tab);
  }

  let mainTab = isString(memento.mainTab) ? memento.mainTab : 'graph';
  if (
    mainTab.startsWith('diff:') &&
    !diffTabs.some((d) => `diff:${d.oid}:${d.path}` === mainTab)
  ) {
    mainTab = 'graph';
  }

  const selectedId =
    isString(memento.selectedId) &&
    current.branchIds.includes(memento.selectedId)
      ? memento.selectedId
      : null;

  let selectedCommit: { oid: string; branches: string[] } | null = null;
  const sc = memento.selectedCommit as Record<string, unknown> | null;
  if (sc && typeof sc === 'object' && isString(sc.oid)) {
    selectedCommit = {
      oid: sc.oid,
      branches: Array.isArray(sc.branches) ? sc.branches.filter(isString) : [],
    };
  }

  return {
    selectedId,
    mainTab,
    selectedCommit,
    diffTabs,
    hiddenBranches: Array.isArray(memento.hiddenBranches)
      ? memento.hiddenBranches.filter(isString)
      : [],
    // El grafo aún no está montado: el tope real lo aplica restoreScroll.
    graphScrollTop:
      typeof memento.graphScrollTop === 'number' &&
      Number.isFinite(memento.graphScrollTop)
        ? Math.max(memento.graphScrollTop, 0)
        : 0,
  };
}
