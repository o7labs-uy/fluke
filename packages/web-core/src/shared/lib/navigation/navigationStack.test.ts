// #852 — lógica pura de la pila de navegación (memento).
// La implementación vive en ./navigationStack.
import { describe, expect, it } from 'vitest';
import {
  MAX_STACK_DEPTH,
  clearStack,
  deserializeStack,
  popCaller,
  pushCaller,
  serializeStack,
  type StackEntry,
} from './navigationStack';

const entry = (path: string, extra: Partial<StackEntry> = {}): StackEntry => ({
  path,
  ...extra,
});

describe('pushCaller', () => {
  it('apila el llamador con path+search y su memento', () => {
    const stack = pushCaller(
      [],
      entry('/issues?state=open&labels=P1&groupBy=milestone', {
        key: 'issues',
        memento: { scroll: 120 },
      })
    );
    expect(stack).toHaveLength(1);
    expect(stack[0].path).toBe('/issues?state=open&labels=P1&groupBy=milestone');
    expect(stack[0].memento).toEqual({ scroll: 120 });
    expect(stack[0].key).toBe('issues');
  });

  it('no muta la pila recibida', () => {
    const original: StackEntry[] = [entry('/dashboard')];
    pushCaller(original, entry('/issues'));
    expect(original).toHaveLength(1);
  });

  it('secundaria -> secundaria apila (un nivel por llamador)', () => {
    let s: StackEntry[] = [];
    s = pushCaller(s, entry('/issues'));
    s = pushCaller(s, entry('/issues/1'));
    s = pushCaller(s, entry('/workspaces/a'));
    expect(s.map((e) => e.path)).toEqual([
      '/issues',
      '/issues/1',
      '/workspaces/a',
    ]);
  });

  it('no duplica el mismo llamador consecutivo (doble clic)', () => {
    let s = pushCaller([], entry('/issues?x=1'));
    s = pushCaller(s, entry('/issues?x=1'));
    expect(s).toHaveLength(1);
  });

  it('permite el mismo path si no es consecutivo', () => {
    let s = pushCaller([], entry('/issues'));
    s = pushCaller(s, entry('/issues/1'));
    s = pushCaller(s, entry('/issues'));
    expect(s).toHaveLength(3);
  });

  it('replace reemplaza el tope en lugar de apilar', () => {
    let s = pushCaller([], entry('/issues'));
    s = pushCaller(s, entry('/workspaces'));
    s = pushCaller(s, entry('/workspaces/first'), { replace: true });
    expect(s.map((e) => e.path)).toEqual(['/issues', '/workspaces/first']);
  });

  it('tope de profundidad: descarta lo más viejo', () => {
    expect(MAX_STACK_DEPTH).toBe(20);
    let s: StackEntry[] = [];
    for (let i = 0; i < MAX_STACK_DEPTH + 5; i++) {
      s = pushCaller(s, entry(`/issues/${i}`));
    }
    expect(s).toHaveLength(MAX_STACK_DEPTH);
    expect(s[0].path).toBe('/issues/5');
    expect(s[s.length - 1].path).toBe(`/issues/${MAX_STACK_DEPTH + 4}`);
  });
});

describe('clearStack', () => {
  it('vacía la pila (navegar a una primaria)', () => {
    expect(clearStack()).toEqual([]);
  });
});

describe('popCaller', () => {
  it('devuelve el tope con su memento y la pila sin él (un nivel)', () => {
    const s = [
      entry('/issues?a=1', { key: 'issues' }),
      entry('/issues/1', { key: 'issue', memento: { tab: 'x' } }),
    ];
    const { entry: popped, stack } = popCaller(s);
    expect(popped?.path).toBe('/issues/1');
    expect(popped?.memento).toEqual({ tab: 'x' });
    expect(stack.map((e) => e.path)).toEqual(['/issues?a=1']);
  });

  it('pila vacía: entry null y pila vacía', () => {
    expect(popCaller([])).toEqual({ entry: null, stack: [] });
  });

  it('no mezcla hosts: si el tope es de otro host no lo devuelve ni desapila', () => {
    const s = [entry('/hosts/h2/workspaces/a', { hostId: 'h2' })];
    const res = popCaller(s, { hostId: 'h1' });
    expect(res.entry).toBeNull();
    expect(res.stack).toEqual(s);
  });

  it('conserva el hostId en la ruta guardada', () => {
    const s = [entry('/hosts/h1/workspaces/a', { hostId: 'h1' })];
    const res = popCaller(s, { hostId: 'h1' });
    expect(res.entry?.path).toBe('/hosts/h1/workspaces/a');
    expect(res.stack).toEqual([]);
  });
});

describe('serializeStack / deserializeStack', () => {
  it('hace round-trip', () => {
    const s = [
      entry('/issues?x=1', { key: 'issues', memento: { scroll: 3 } }),
      entry('/issues/2'),
    ];
    expect(deserializeStack(serializeStack(s))).toEqual(s);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['vacío', ''],
    ['JSON inválido', '{not json'],
    ['no es array', '{"a":1}'],
    ['número', '42'],
  ])('dato corrupto (%s) -> pila vacía sin lanzar', (_n, raw) => {
    expect(deserializeStack(raw as string | null | undefined)).toEqual([]);
  });

  it('descarta entradas inválidas y conserva las válidas', () => {
    const raw = JSON.stringify([
      { path: '/issues' },
      { nopath: true },
      42,
      null,
      { path: 5 },
      { path: '/dashboard' },
    ]);
    expect(deserializeStack(raw).map((e) => e.path)).toEqual([
      '/issues',
      '/dashboard',
    ]);
  });

  it('respeta el tope de profundidad al deserializar', () => {
    const many = Array.from({ length: MAX_STACK_DEPTH + 10 }, (_, i) =>
      entry(`/issues/${i}`)
    );
    expect(deserializeStack(JSON.stringify(many))).toHaveLength(
      MAX_STACK_DEPTH
    );
  });
});
