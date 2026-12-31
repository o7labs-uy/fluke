import { describe, it, expect } from 'vitest';
import {
  SPRINT_MEMENTO_KEY,
  captureSprintMemento,
  resolveSprintMemento,
} from './sprintMemento';

const bounds = { maxScrollTop: 1000, maxScrollLeft: 600 };

describe('sprintMemento (#854)', () => {
  it('usa la key estable "sprint"', () => {
    expect(SPRINT_MEMENTO_KEY).toBe('sprint');
  });

  it('captura y resuelve el scroll horizontal y vertical del tablero', () => {
    const m = captureSprintMemento({ scrollTop: 250, scrollLeft: 120 });
    expect(resolveSprintMemento(m, bounds)).toEqual({
      scrollTop: 250,
      scrollLeft: 120,
    });
  });

  it('no guarda los filtros: ya viven en la URL', () => {
    const m = captureSprintMemento({ scrollTop: 1, scrollLeft: 2 });
    expect(Object.keys(m).sort()).toEqual(['scrollLeft', 'scrollTop']);
  });

  it('clampa cada eje a su máximo actual', () => {
    expect(
      resolveSprintMemento({ scrollTop: 9999, scrollLeft: 9999 }, bounds)
    ).toEqual({ scrollTop: 1000, scrollLeft: 600 });
  });

  it('clampa negativos y no finitos a 0', () => {
    expect(
      resolveSprintMemento({ scrollTop: -5, scrollLeft: Infinity }, bounds)
    ).toEqual({ scrollTop: 0, scrollLeft: 0 });
  });

  it('memento vacío o inválido no restaura nada', () => {
    expect(resolveSprintMemento({}, bounds)).toBeNull();
    expect(
      resolveSprintMemento({ scrollTop: 'x', scrollLeft: null }, bounds)
    ).toBeNull();
  });

  it('un eje faltante se toma como 0 si el otro es válido', () => {
    expect(resolveSprintMemento({ scrollTop: 40 }, bounds)).toEqual({
      scrollTop: 40,
      scrollLeft: 0,
    });
  });
});
