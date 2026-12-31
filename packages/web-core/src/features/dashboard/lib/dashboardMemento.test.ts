import { describe, it, expect } from 'vitest';
import {
  DASHBOARD_MEMENTO_KEY,
  captureDashboardMemento,
  resolveDashboardMemento,
} from './dashboardMemento';

describe('dashboardMemento (#854)', () => {
  it('usa la key estable "dashboard"', () => {
    expect(DASHBOARD_MEMENTO_KEY).toBe('dashboard');
  });

  it('captura el scroll de la página', () => {
    const m = captureDashboardMemento({ scrollTop: 420 });
    expect(resolveDashboardMemento(m, { maxScrollTop: 2000 })).toEqual({
      scrollTop: 420,
    });
  });

  it('captura el panel/pestaña elegido localmente', () => {
    const m = captureDashboardMemento({ scrollTop: 10, panel: 'running' });
    expect(resolveDashboardMemento(m, { maxScrollTop: 2000 })).toEqual({
      scrollTop: 10,
      panel: 'running',
    });
  });

  it('clampa el scroll al máximo actual (contenido más corto al volver)', () => {
    const m = captureDashboardMemento({ scrollTop: 5000 });
    expect(resolveDashboardMemento(m, { maxScrollTop: 800 })?.scrollTop).toBe(
      800
    );
  });

  it('clampa scroll negativo o no finito a 0', () => {
    expect(
      resolveDashboardMemento({ scrollTop: -30 }, { maxScrollTop: 800 })
        ?.scrollTop
    ).toBe(0);
    expect(
      resolveDashboardMemento({ scrollTop: NaN }, { maxScrollTop: 800 })
        ?.scrollTop
    ).toBe(0);
  });

  it('memento vacío o con tipos inválidos no restaura nada', () => {
    expect(resolveDashboardMemento({}, { maxScrollTop: 800 })).toBeNull();
    expect(
      resolveDashboardMemento({ scrollTop: 'abajo' }, { maxScrollTop: 800 })
    ).toBeNull();
  });

  it('max scroll 0 (sin datos todavía) deja el scroll en 0', () => {
    expect(
      resolveDashboardMemento({ scrollTop: 300 }, { maxScrollTop: 0 })
        ?.scrollTop
    ).toBe(0);
  });
});
