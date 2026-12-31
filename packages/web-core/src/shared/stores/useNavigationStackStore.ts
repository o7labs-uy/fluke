// #852 — Pila de navegación tipo memento/undo (design/SHELL-SPEC.md R12).
//
// - Pantallas primarias (rail): raíz. Navegar a una vacía la pila.
// - Pantallas secundarias: al entrar se apila el llamador (path + search y el
//   memento que la pantalla llamadora entregó vía useNavigationMemento).
//   Secundaria -> secundaria apila; cada pop baja un solo nivel.
// - `replace` no apila: el tope no cambia (no hay llamador fantasma).
// - Sin llamador (link directo, F5 sin pila, pop fallido) la flecha usa el
//   padre de la sección (getParentDestination).
// - Tope de 20 niveles; se persiste en sessionStorage (por pestaña).
// Alcance de #852: ninguna pantalla registra aún useNavigationMemento; la
// restauración de selección y scroll es de los issues de la ola 1 (acordado en
// el issue). Hoy se restaura ruta + search.
// El historial del navegador (Atrás / Alt+Flecha) no alimenta esta pila.
import { create } from 'zustand';
import {
  clearStack,
  deserializeStack,
  popCaller as popCallerPure,
  pushCaller as pushCallerPure,
  serializeStack,
  type StackEntry,
} from '@/shared/lib/navigation/navigationStack';

const STORAGE_KEY = 'fluke.navigationStack';

function readStorage(): StackEntry[] {
  try {
    return deserializeStack(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeStorage(stack: StackEntry[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, serializeStack(stack));
  } catch {
    // lleno o bloqueado: la pila sigue viva en memoria
  }
}

export type PendingRestore = {
  key: string;
  memento: Record<string, unknown>;
};

interface NavigationStackState {
  stack: StackEntry[];
  /** Memento entregado por un pop, a consumir por la pantalla destino. */
  pendingRestore: PendingRestore | null;
  pushCaller: (entry: StackEntry, options?: { replace?: boolean }) => void;
  popCaller: (options?: { hostId?: string | null }) => StackEntry | null;
  peek: () => StackEntry | null;
  clear: () => void;
  setPendingRestore: (pending: PendingRestore | null) => void;
  consumeRestore: (key: string) => Record<string, unknown> | null;
}

export const useNavigationStackStore = create<NavigationStackState>(
  (set, get) => ({
    stack: readStorage(),
    pendingRestore: null,
    pushCaller: (entry, options) => {
      const stack = pushCallerPure(get().stack, entry, options);
      writeStorage(stack);
      set({ stack });
    },
    popCaller: (options) => {
      const res = popCallerPure(get().stack, options);
      if (!res.entry) return null;
      writeStorage(res.stack);
      set({ stack: res.stack });
      return res.entry;
    },
    peek: () => get().stack[get().stack.length - 1] ?? null,
    clear: () => {
      const stack = clearStack();
      writeStorage(stack);
      set({ stack, pendingRestore: null });
    },
    setPendingRestore: (pendingRestore) => set({ pendingRestore }),
    consumeRestore: (key) => {
      const pending = get().pendingRestore;
      if (!pending || pending.key !== key) return null;
      set({ pendingRestore: null });
      return pending.memento;
    },
  })
);
