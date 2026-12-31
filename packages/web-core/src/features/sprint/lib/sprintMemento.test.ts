import { describe, it, expect } from 'vitest';
import {
  SPRINT_MEMENTO_KEY,
  captureSprintMemento,
  resolveSprintMemento,
} from './sprintMemento';

describe('sprintMemento (#854)', () => {
  it('usa la key estable "sprint"', () => {
    expect(SPRINT_MEMENTO_KEY).toBe('sprint');
  });

  it('captura y resuelve el scroll horizontal y el de cada columna', () => {
    const m = captureSprintMemento({
      scrollLeft: 120,
      columns: { backlog: 250, inProgress: 40 },
    });
    expect(resolveSprintMemento(m)).toEqual({
      scrollLeft: 120,
      columns: { backlog: 250, inProgress: 40 },
    });
  });

  it('no guarda los filtros: ya viven en la URL', () => {
    const m = captureSprintMemento({ scrollLeft: 2, columns: {} });
    expect(Object.keys(m).sort()).toEqual(['columns', 'scrollLeft']);
  });

  it('no recorta contra el tamaño actual (el contenido puede crecer)', () => {
    expect(
      resolveSprintMemento({ scrollLeft: 9999, columns: { done: 9999 } })
    ).toEqual({ scrollLeft: 9999, columns: { done: 9999 } });
  });

  it('negativos y no finitos quedan en 0', () => {
    expect(
      resolveSprintMemento({ scrollLeft: -5, columns: { done: Infinity } })
    ).toEqual({ scrollLeft: 0, columns: { done: 0 } });
  });

  it('memento vacío o inválido no restaura nada', () => {
    expect(resolveSprintMemento({})).toBeNull();
    expect(
      resolveSprintMemento({ scrollLeft: 'x', columns: [1, 2] })
    ).toBeNull();
  });

  it('entradas de columna no numéricas se descartan', () => {
    expect(
      resolveSprintMemento({ columns: { backlog: 30, queued: 'x' } })
    ).toEqual({ scrollLeft: 0, columns: { backlog: 30 } });
  });
});
