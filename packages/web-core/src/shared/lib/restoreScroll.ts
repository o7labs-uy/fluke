// #854 — utilidades de scroll para restaurar mementos de navegación.

export function clampScroll(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max)) return 0;
  return Math.min(Math.max(value, 0), Math.max(max, 0));
}

/** Valor de scroll válido: finito y >= 0 (sin recortar al máximo). */
export function sanitizeScroll(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function maxScroll(el: HTMLElement): { top: number; left: number } {
  return {
    top: Math.max(el.scrollHeight - el.clientHeight, 0),
    left: Math.max(el.scrollWidth - el.clientWidth, 0),
  };
}

/**
 * Aplica el scroll pedido; si el contenido todavía no es lo bastante alto
 * (datos cargando) reintenta por frame hasta `maxFrames`. Devuelve cancel.
 */
export function restoreScroll(
  el: HTMLElement,
  target: { top?: number; left?: number },
  maxFrames = 120
): () => void {
  let frame = 0;
  let raf = 0;
  const step = () => {
    const max = maxScroll(el);
    const top =
      target.top === undefined ? undefined : clampScroll(target.top, max.top);
    const left =
      target.left === undefined
        ? undefined
        : clampScroll(target.left, max.left);
    if (top !== undefined) el.scrollTop = top;
    if (left !== undefined) el.scrollLeft = left;
    const reached =
      (target.top === undefined || target.top <= max.top) &&
      (target.left === undefined || target.left <= max.left);
    frame += 1;
    if (!reached && frame < maxFrames) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
