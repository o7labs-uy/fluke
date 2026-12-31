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
    expect(resolveDashboardMemento(m)).toEqual({ scrollTop: 420 });
  });

  it('no recorta contra la altura actual (el contenido puede crecer)', () => {
    expect(resolveDashboardMemento({ scrollTop: 5000 })?.scrollTop).toBe(5000);
  });

  it('scroll negativo o no finito queda en 0', () => {
    expect(resolveDashboardMemento({ scrollTop: -30 })?.scrollTop).toBe(0);
    expect(resolveDashboardMemento({ scrollTop: NaN })?.scrollTop).toBe(0);
  });

  it('memento vacío o con tipos inválidos no restaura nada', () => {
    expect(resolveDashboardMemento({})).toBeNull();
    expect(resolveDashboardMemento({ scrollTop: 'abajo' })).toBeNull();
  });
});
