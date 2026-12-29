// #852 — lógica pura de la pila de navegación (memento). Sin React ni storage.

export const MAX_STACK_DEPTH = 20;

export type StackEntry = {
  /** Ruta completa del llamador: path + search. */
  path: string;
  /** Clave de la pantalla llamadora (useNavigationMemento). */
  key?: string;
  /** Snapshot opaco que entregó la pantalla llamadora. */
  memento?: Record<string, unknown>;
  /** Host remoto del llamador, para no mezclar pilas entre hosts. */
  hostId?: string;
};

export function pushCaller(
  stack: readonly StackEntry[],
  entry: StackEntry,
  options?: { replace?: boolean }
): StackEntry[] {
  const top = stack[stack.length - 1];
  let next: StackEntry[];
  if (options?.replace && stack.length > 0) {
    next = [...stack.slice(0, -1), entry];
  } else if (top && top.path === entry.path) {
    // Doble clic / navegaciones encadenadas: no duplicar el llamador.
    next = [...stack];
  } else {
    next = [...stack, entry];
  }
  return next.length > MAX_STACK_DEPTH ? next.slice(-MAX_STACK_DEPTH) : next;
}

export function clearStack(): StackEntry[] {
  return [];
}

export function popCaller(
  stack: readonly StackEntry[],
  options?: { hostId?: string | null }
): { entry: StackEntry | null; stack: StackEntry[] } {
  const top = stack[stack.length - 1];
  if (!top) return { entry: null, stack: [] };
  if (
    options?.hostId !== undefined &&
    top.hostId !== undefined &&
    top.hostId !== options.hostId
  ) {
    return { entry: null, stack: [...stack] };
  }
  return { entry: top, stack: stack.slice(0, -1) };
}

export function serializeStack(stack: readonly StackEntry[]): string {
  return JSON.stringify(stack);
}

function toEntry(raw: unknown): StackEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.path !== 'string') return null;
  const entry: StackEntry = { path: r.path };
  if (typeof r.key === 'string') entry.key = r.key;
  if (typeof r.hostId === 'string') entry.hostId = r.hostId;
  if (r.memento && typeof r.memento === 'object' && !Array.isArray(r.memento)) {
    entry.memento = r.memento as Record<string, unknown>;
  }
  return entry;
}

/** Tolerante: cualquier dato corrupto devuelve una pila vacía o parcial. */
export function deserializeStack(raw: string | null | undefined): StackEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries = parsed
      .map(toEntry)
      .filter((e): e is StackEntry => e !== null);
    return entries.slice(-MAX_STACK_DEPTH);
  } catch {
    return [];
  }
}
