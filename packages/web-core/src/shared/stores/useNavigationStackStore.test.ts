// #852 — store de la pila de navegación, persistido en sessionStorage.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'fluke.navigationStack';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

async function loadStore(storage: unknown) {
  vi.resetModules();
  vi.stubGlobal('sessionStorage', storage);
  const mod = await import('./useNavigationStackStore');
  return mod.useNavigationStackStore;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('useNavigationStackStore', () => {
  it('arranca vacío sin sessionStorage previo', async () => {
    const store = await loadStore(fakeStorage());
    expect(store.getState().stack).toEqual([]);
  });

  it('pushCaller apila y persiste en sessionStorage', async () => {
    const storage = fakeStorage();
    const store = await loadStore(storage);
    store.getState().pushCaller({ path: '/issues?state=open', key: 'issues' });
    expect(store.getState().stack).toHaveLength(1);
    expect(storage.data.get(KEY)).toContain('/issues?state=open');
  });

  it('rehidrata la pila tras recarga (F5) desde sessionStorage', async () => {
    const storage = fakeStorage();
    const first = await loadStore(storage);
    first.getState().pushCaller({ path: '/issues?a=1', key: 'issues' });
    const second = await loadStore(storage);
    expect(second.getState().stack.map((e) => e.path)).toEqual(['/issues?a=1']);
  });

  it('JSON corrupto en sessionStorage -> pila vacía, no rompe', async () => {
    const store = await loadStore(fakeStorage({ [KEY]: '{{{corrupto' }));
    expect(store.getState().stack).toEqual([]);
  });

  it('sessionStorage que lanza (lleno/bloqueado) no rompe push ni pop', async () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const store = await loadStore(throwing);
    expect(store.getState().stack).toEqual([]);
    expect(() => store.getState().pushCaller({ path: '/issues' })).not.toThrow();
    expect(store.getState().stack).toHaveLength(1);
    expect(() => store.getState().popCaller()).not.toThrow();
  });

  it('popCaller desapila un nivel y devuelve la entrada con su memento', async () => {
    const store = await loadStore(fakeStorage());
    store.getState().pushCaller({ path: '/issues' });
    store
      .getState()
      .pushCaller({ path: '/issues/1', key: 'issue', memento: { n: 1 } });
    const popped = store.getState().popCaller();
    expect(popped?.path).toBe('/issues/1');
    expect(popped?.memento).toEqual({ n: 1 });
    expect(store.getState().stack.map((e) => e.path)).toEqual(['/issues']);
  });

  it('popCaller con pila vacía devuelve null', async () => {
    const store = await loadStore(fakeStorage());
    expect(store.getState().popCaller()).toBeNull();
  });

  it('clear vacía la pila y lo persiste (ir a una primaria)', async () => {
    const storage = fakeStorage();
    const store = await loadStore(storage);
    store.getState().pushCaller({ path: '/issues' });
    store.getState().clear();
    expect(store.getState().stack).toEqual([]);
    const again = await loadStore(storage);
    expect(again.getState().stack).toEqual([]);
  });

  it('replace reemplaza el tope; doble push idéntico no duplica', async () => {
    const store = await loadStore(fakeStorage());
    store.getState().pushCaller({ path: '/issues' });
    store.getState().pushCaller({ path: '/issues' });
    expect(store.getState().stack).toHaveLength(1);
    store.getState().pushCaller({ path: '/dashboard' }, { replace: true });
    expect(store.getState().stack.map((e) => e.path)).toEqual(['/dashboard']);
  });

  it('peek devuelve el tope sin desapilar', async () => {
    const store = await loadStore(fakeStorage());
    store.getState().pushCaller({ path: '/issues' });
    expect(store.getState().peek()?.path).toBe('/issues');
    expect(store.getState().stack).toHaveLength(1);
  });
});
