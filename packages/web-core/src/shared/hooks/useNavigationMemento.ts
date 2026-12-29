// #852 — contrato para que una pantalla aporte y restaure estado que no vive
// en la URL (selección, scroll, pestaña local) al ir y volver por la pila.
import { useEffect, useRef } from 'react';
import { useNavigationStackStore } from '@/shared/stores/useNavigationStackStore';

export type NavigationMemento = Record<string, unknown>;

let activeCapture: { key: string; capture: () => NavigationMemento } | null =
  null;

/** Memento de la pantalla montada, para apilarlo al salir hacia una secundaria. */
export function captureActiveMemento(): {
  key: string;
  memento: NavigationMemento;
} | null {
  if (!activeCapture) return null;
  try {
    return { key: activeCapture.key, memento: activeCapture.capture() };
  } catch {
    return null;
  }
}

export function useNavigationMemento(options: {
  /** Clave estable de la pantalla (p. ej. 'issues', 'dashboard'). */
  key: string;
  /** Se llama al salir hacia una secundaria; lo que devuelve se apila junto a la ruta. */
  capture: () => NavigationMemento;
  /** Se llama una vez, cuando la pantalla vuelve a montarse por un pop con un memento de su misma key. */
  restore: (memento: NavigationMemento) => void;
}): void {
  const { key } = options;
  const captureRef = useRef(options.capture);
  const restoreRef = useRef(options.restore);
  captureRef.current = options.capture;
  restoreRef.current = options.restore;

  useEffect(() => {
    const registration = { key, capture: () => captureRef.current() };
    activeCapture = registration;
    const memento = useNavigationStackStore.getState().consumeRestore(key);
    if (memento) restoreRef.current(memento);
    return () => {
      if (activeCapture === registration) activeCapture = null;
    };
  }, [key]);
}
