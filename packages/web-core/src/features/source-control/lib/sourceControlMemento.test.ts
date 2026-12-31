import { describe, it, expect } from 'vitest';
import {
  SOURCE_CONTROL_MEMENTO_KEY,
  captureSourceControlMemento,
  resolveSourceControlMemento,
} from './sourceControlMemento';

const state = {
  repoId: 'repo-1',
  selectedId: 'branch-a',
  mainTab: 'changes',
  selectedCommit: { oid: 'abc123', branches: ['main'] },
  diffTabs: [
    { oid: 'abc123', path: 'src/a.ts' },
    { oid: 'def456', path: 'src/b.ts' },
  ],
  hiddenBranches: ['old-branch'],
  graphScrollTop: 340,
};

const current = {
  repoId: 'repo-1',
  branchIds: ['branch-a', 'branch-b'],
};

describe('sourceControlMemento (#854)', () => {
  it('usa la key estable "source-control"', () => {
    expect(SOURCE_CONTROL_MEMENTO_KEY).toBe('source-control');
  });

  it('round-trip: misma rama, pestaña, commit, tabs de diff y scroll', () => {
    const m = captureSourceControlMemento(state);
    expect(resolveSourceControlMemento(m, current)).toEqual({
      selectedId: 'branch-a',
      mainTab: 'changes',
      selectedCommit: { oid: 'abc123', branches: ['main'] },
      diffTabs: state.diffTabs,
      hiddenBranches: ['old-branch'],
      graphScrollTop: 340,
    });
  });

  it('rama que ya no está en la flota: vuelve con selección vacía, sin error', () => {
    const m = captureSourceControlMemento(state);
    const r = resolveSourceControlMemento(m, {
      ...current,
      branchIds: ['branch-b'],
    });
    expect(r).not.toBeNull();
    expect(r?.selectedId).toBeNull();
    expect(r?.mainTab).toBe('changes');
    expect(r?.diffTabs).toEqual(state.diffTabs);
  });

  it('omite tabs de diff cuyo workspace ya no existe y restaura el resto', () => {
    const m = captureSourceControlMemento(state);
    const r = resolveSourceControlMemento(m, {
      ...current,
      isDiffTabAvailable: (tab: { oid: string; path: string }) =>
        tab.path !== 'src/a.ts',
    });
    expect(r?.diffTabs).toEqual([{ oid: 'def456', path: 'src/b.ts' }]);
  });

  it('si la pestaña activa era un diff omitido, cae a "graph"', () => {
    const m = captureSourceControlMemento({
      ...state,
      mainTab: 'diff:abc123:src/a.ts',
    });
    const r = resolveSourceControlMemento(m, {
      ...current,
      isDiffTabAvailable: (tab: { oid: string; path: string }) =>
        tab.path !== 'src/a.ts',
    });
    expect(r?.mainTab).toBe('graph');
  });

  it('repo distinto al capturado: el memento se descarta', () => {
    const m = captureSourceControlMemento(state);
    expect(
      resolveSourceControlMemento(m, { ...current, repoId: 'repo-2' })
    ).toBeNull();
  });

  it('memento vacío o de forma inválida se ignora', () => {
    expect(resolveSourceControlMemento({}, current)).toBeNull();
    expect(() =>
      resolveSourceControlMemento({ repoId: 'repo-1', diffTabs: 'x' }, current)
    ).not.toThrow();
  });

  it('scroll del grafo negativo o no finito queda en 0', () => {
    expect(
      resolveSourceControlMemento(
        captureSourceControlMemento({ ...state, graphScrollTop: -5 }),
        current
      )?.graphScrollTop
    ).toBe(0);
    expect(
      resolveSourceControlMemento(
        captureSourceControlMemento({ ...state, graphScrollTop: NaN }),
        current
      )?.graphScrollTop
    ).toBe(0);
  });

  it('entradas de diffTabs malformadas se descartan sin romper', () => {
    const r = resolveSourceControlMemento(
      {
        repoId: 'repo-1',
        mainTab: 'graph',
        diffTabs: [{ oid: 1 }, null, { oid: 'x', path: 'p' }],
      },
      current
    );
    expect(r?.diffTabs).toEqual([{ oid: 'x', path: 'p' }]);
  });
});
