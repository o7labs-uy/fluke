// #853 — estado de Issues que no vive en la URL y que la pila de navegación
// debe devolver al volver con la flecha: selección, scroll y bandas del Plan.

export const ISSUES_MEMENTO_KEY = 'issues';

export interface IssuesMemento {
  selectedIssueIds: string[];
  anchorIssueId: string | null;
  scrollTop: number;
  collapsedBands: string[];
  /** Issue que se abrió al salir (página o drawer); queda marcado al volver. */
  openedIssueId?: string;
}

export interface IssuesRestorePlan {
  selectedIssueIds: Set<string>;
  anchorIssueId: string | null;
  scrollTop: number;
  collapsedBands: Set<string>;
  openedIssueId: string | null;
}

export function captureIssuesMemento(input: {
  selectedIssueIds: ReadonlySet<string>;
  anchorIssueId: string | null;
  scrollTop: number | null;
  collapsedBands?: readonly string[];
  openedIssueId?: string | null;
}): IssuesMemento {
  return {
    selectedIssueIds: [...input.selectedIssueIds],
    anchorIssueId: input.anchorIssueId,
    scrollTop: input.scrollTop ?? 0,
    collapsedBands: [...(input.collapsedBands ?? [])],
    ...(input.openedIssueId ? { openedIssueId: input.openedIssueId } : {}),
  };
}

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Valida un memento crudo de la pila; null si es vacío, ajeno o malformado. */
export function parseIssuesMemento(raw: unknown): IssuesMemento | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.key !== undefined && r.key !== ISSUES_MEMENTO_KEY) return null;
  if (!isStringArray(r.selectedIssueIds)) return null;
  if (typeof r.scrollTop !== 'number' || !Number.isFinite(r.scrollTop)) {
    return null;
  }
  const anchor = r.anchorIssueId;
  if (anchor !== null && anchor !== undefined && typeof anchor !== 'string') {
    return null;
  }
  const bands = r.collapsedBands;
  if (bands !== undefined && !isStringArray(bands)) return null;
  const opened = r.openedIssueId;
  if (opened !== undefined && typeof opened !== 'string') return null;
  return {
    selectedIssueIds: r.selectedIssueIds,
    anchorIssueId: anchor ?? null,
    scrollTop: r.scrollTop,
    collapsedBands: bands ?? [],
    ...(opened ? { openedIssueId: opened } : {}),
  };
}

export function clampScrollTop(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): number {
  if (Number.isNaN(scrollTop)) return 0;
  const max = Math.max(0, scrollHeight - clientHeight);
  return Math.min(Math.max(0, scrollTop), max);
}

/** Resuelve qué reponer contra los datos actuales: solo ids presentes, scroll acotado. */
export function resolveIssuesRestore(
  memento: IssuesMemento,
  current: {
    issueIds: readonly string[];
    scrollHeight: number;
    clientHeight: number;
  }
): IssuesRestorePlan {
  const present = new Set(current.issueIds);
  return {
    selectedIssueIds: new Set(
      memento.selectedIssueIds.filter((id) => present.has(id))
    ),
    anchorIssueId:
      memento.anchorIssueId && present.has(memento.anchorIssueId)
        ? memento.anchorIssueId
        : null,
    scrollTop: clampScrollTop(
      memento.scrollTop,
      current.scrollHeight,
      current.clientHeight
    ),
    collapsedBands: new Set(memento.collapsedBands),
    openedIssueId:
      memento.openedIssueId && present.has(memento.openedIssueId)
        ? memento.openedIssueId
        : null,
  };
}
