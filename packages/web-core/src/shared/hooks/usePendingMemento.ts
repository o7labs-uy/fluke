// #854 — patrón común de las pantallas llamadoras: registrar el memento,
// guardar el que llega por un pop y aplicarlo UNA vez cuando la pantalla está
// lista (datos renderizados). Si nunca está lista, no se reintenta.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useNavigationMemento,
  type NavigationMemento,
} from '@/shared/hooks/useNavigationMemento';
import { restoreScroll } from '@/shared/lib/restoreScroll';

export function usePendingMemento<R>(options: {
  key: string;
  capture: () => NavigationMemento;
  /** true cuando los datos ya están renderizados y se puede restaurar. */
  ready: boolean;
  /** Valida el memento contra el estado actual; null = no restaurar. */
  resolve: (memento: NavigationMemento) => R | null;
  /** Aplica lo resuelto; `scrollTo` restaura scroll con reintento acotado. */
  apply: (
    resolved: R,
    scrollTo: (
      el: HTMLElement,
      target: { top?: number; left?: number }
    ) => void
  ) => void;
}): void {
  const [pending, setPending] = useState<NavigationMemento | null>(null);
  const cancelsRef = useRef<Set<() => void>>(new Set());
  const resolveRef = useRef(options.resolve);
  const applyRef = useRef(options.apply);
  resolveRef.current = options.resolve;
  applyRef.current = options.apply;

  useNavigationMemento({
    key: options.key,
    capture: options.capture,
    restore: setPending,
  });

  const scrollTo = useCallback(
    (el: HTMLElement, target: { top?: number; left?: number }) => {
      cancelsRef.current.add(restoreScroll(el, target));
    },
    []
  );

  useEffect(() => {
    const cancels = cancelsRef.current;
    return () => {
      cancels.forEach((cancel) => cancel());
      cancels.clear();
    };
  }, []);

  useEffect(() => {
    if (!pending || !options.ready) return;
    setPending(null);
    const resolved = resolveRef.current(pending);
    if (resolved !== null) applyRef.current(resolved, scrollTo);
  }, [pending, options.ready, scrollTo]);
}
