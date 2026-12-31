import { describe, it, expect } from 'vitest';
import {
  ISSUES_MEMENTO_KEY,
  captureIssuesMemento,
  parseIssuesMemento,
  resolveIssuesRestore,
  clampScrollTop,
} from './issuesMemento';

describe('captureIssuesMemento', () => {
  it('guarda seleccion, ancla, scroll y bandas colapsadas del Plan', () => {
    const memento = captureIssuesMemento({
      selectedIssueIds: new Set(['a', 'b', 'c']),
      anchorIssueId: 'a',
      scrollTop: 420,
      collapsedBands: ['m1', 'm2'],
    });
    expect(memento).toEqual({
      selectedIssueIds: ['a', 'b', 'c'],
      anchorIssueId: 'a',
      scrollTop: 420,
      collapsedBands: ['m1', 'm2'],
    });
  });

  it('tolera un contenedor inexistente (scroll 0) y sin bandas', () => {
    const memento = captureIssuesMemento({
      selectedIssueIds: new Set<string>(),
      anchorIssueId: null,
      scrollTop: null,
    });
    expect(memento.scrollTop).toBe(0);
    expect(memento.selectedIssueIds).toEqual([]);
    expect(memento.anchorIssueId).toBeNull();
    expect(memento.collapsedBands).toEqual([]);
  });

  it('es serializable (la pila lo puede persistir)', () => {
    const memento = captureIssuesMemento({
      selectedIssueIds: new Set(['a']),
      anchorIssueId: 'a',
      scrollTop: 10,
    });
    expect(JSON.parse(JSON.stringify(memento))).toEqual(memento);
  });
});

describe('parseIssuesMemento', () => {
  it('ignora un memento vacio o undefined', () => {
    expect(parseIssuesMemento({})).toBeNull();
    expect(parseIssuesMemento(undefined)).toBeNull();
    expect(parseIssuesMemento(null)).toBeNull();
  });

  it('ignora un memento de otra key', () => {
    expect(
      parseIssuesMemento({
        key: 'dashboard',
        selectedIssueIds: ['a'],
        scrollTop: 100,
      })
    ).toBeNull();
  });

  it('ignora datos con forma invalida sin lanzar', () => {
    expect(
      parseIssuesMemento({ selectedIssueIds: 'a', scrollTop: 'x' })
    ).toBeNull();
  });

  it('acepta el resultado de capture', () => {
    const captured = captureIssuesMemento({
      selectedIssueIds: new Set(['a', 'b']),
      anchorIssueId: 'b',
      scrollTop: 50,
      collapsedBands: ['m1'],
    });
    expect(parseIssuesMemento(captured)).toEqual(captured);
    expect(ISSUES_MEMENTO_KEY).toBe('issues');
  });
});

describe('resolveIssuesRestore', () => {
  const base = {
    selectedIssueIds: ['a', 'b', 'gone'],
    anchorIssueId: 'a',
    scrollTop: 500,
    collapsedBands: ['m1'],
  };

  it('filtra la seleccion contra los issues actuales (criterio 5)', () => {
    const r = resolveIssuesRestore(base, {
      issueIds: ['a', 'b', 'c'],
      scrollHeight: 2000,
      clientHeight: 800,
    });
    expect([...r.selectedIssueIds].sort()).toEqual(['a', 'b']);
  });

  it('descarta el ancla si ya no esta en la lista', () => {
    const r = resolveIssuesRestore(
      { ...base, anchorIssueId: 'gone' },
      { issueIds: ['a', 'b'], scrollHeight: 2000, clientHeight: 800 }
    );
    expect(r.anchorIssueId).toBeNull();
  });

  it('no falla si ningun id sigue presente', () => {
    const r = resolveIssuesRestore(base, {
      issueIds: ['x'],
      scrollHeight: 2000,
      clientHeight: 800,
    });
    expect(r.selectedIssueIds.size).toBe(0);
    expect(r.anchorIssueId).toBeNull();
  });

  it('conserva las bandas colapsadas', () => {
    const r = resolveIssuesRestore(base, {
      issueIds: ['a'],
      scrollHeight: 2000,
      clientHeight: 800,
    });
    expect([...r.collapsedBands]).toEqual(['m1']);
  });

  it('recorta el scroll cuando el contenido es mas corto', () => {
    const r = resolveIssuesRestore(base, {
      issueIds: ['a'],
      scrollHeight: 900,
      clientHeight: 800,
    });
    expect(r.scrollTop).toBe(100);
  });

  it('mantiene el scroll si cabe', () => {
    const r = resolveIssuesRestore(base, {
      issueIds: ['a'],
      scrollHeight: 2000,
      clientHeight: 800,
    });
    expect(r.scrollTop).toBe(500);
  });
});

describe('clampScrollTop', () => {
  it('queda entre 0 y el maximo scrolleable', () => {
    expect(clampScrollTop(500, 2000, 800)).toBe(500);
    expect(clampScrollTop(5000, 2000, 800)).toBe(1200);
    expect(clampScrollTop(-20, 2000, 800)).toBe(0);
  });

  it('es 0 cuando el contenido cabe entero', () => {
    expect(clampScrollTop(300, 500, 800)).toBe(0);
  });

  it('trata NaN como 0', () => {
    expect(clampScrollTop(Number.NaN, 2000, 800)).toBe(0);
  });
});

describe('openedIssueId', () => {
  it('se captura y sobrevive a parse', () => {
    const captured = captureIssuesMemento({
      selectedIssueIds: new Set<string>(),
      anchorIssueId: null,
      scrollTop: 0,
      openedIssueId: 'x',
    });
    expect(captured.openedIssueId).toBe('x');
    expect(parseIssuesMemento(captured)?.openedIssueId).toBe('x');
  });

  it('rechaza un openedIssueId que no es string', () => {
    expect(
      parseIssuesMemento({
        selectedIssueIds: [],
        scrollTop: 0,
        openedIssueId: 5,
      })
    ).toBeNull();
  });

  it('llega a la vista si sigue en la lista y se descarta si no', () => {
    const memento = captureIssuesMemento({
      selectedIssueIds: new Set<string>(),
      anchorIssueId: null,
      scrollTop: 0,
      openedIssueId: 'x',
    });
    const dims = { scrollHeight: 100, clientHeight: 100 };
    expect(
      resolveIssuesRestore(memento, { issueIds: ['x'], ...dims }).openedIssueId
    ).toBe('x');
    expect(
      resolveIssuesRestore(memento, { issueIds: ['y'], ...dims }).openedIssueId
    ).toBeNull();
  });
});
