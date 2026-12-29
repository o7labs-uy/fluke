// #852 — clasificación primaria/secundaria y "padre" por sección.
// La implementación vive en ./destinationKind (lógica pura sobre AppDestination).
import { describe, expect, it } from 'vitest';
import type { AppDestination } from '../routes/appNavigation';
import {
  getParentDestination,
  isPrimaryDestination,
  isSecondaryDestination,
} from './destinationKind';

const PRIMARY: AppDestination[] = [
  { kind: 'dashboard' },
  { kind: 'fluke' },
  { kind: 'issues' },
  { kind: 'issues', repoId: 'r1' },
  { kind: 'workers' },
  { kind: 'ci-pipelines' },
  // Buscar del rail abre /workspaces
  { kind: 'workspaces' },
  { kind: 'workspaces', hostId: 'h1' },
];

const SECONDARY: AppDestination[] = [
  { kind: 'issue', issueNumber: 123 },
  { kind: 'issue', issueNumber: 123, repoId: 'r1' },
  { kind: 'workspace', workspaceId: 'w1' },
  { kind: 'workspace', workspaceId: 'w1', hostId: 'h1' },
  { kind: 'workspace-vscode', workspaceId: 'w1' },
  { kind: 'pilot-report' },
  { kind: 'export' },
  { kind: 'source-control' },
  { kind: 'sprint' },
  { kind: 'sprint', repoId: 'r1' },
];

// Sin pantalla propia con flecha: nunca secundarias.
const NEITHER: AppDestination[] = [
  { kind: 'root' },
  { kind: 'onboarding' },
  { kind: 'onboarding-sign-in' },
];

describe('isPrimaryDestination / isSecondaryDestination', () => {
  it.each(PRIMARY)('%j es primaria', (d) => {
    expect(isPrimaryDestination(d)).toBe(true);
    expect(isSecondaryDestination(d)).toBe(false);
  });

  it.each(SECONDARY)('%j es secundaria', (d) => {
    expect(isSecondaryDestination(d)).toBe(true);
    expect(isPrimaryDestination(d)).toBe(false);
  });

  it.each(NEITHER)('%j no es secundaria (sin flecha)', (d) => {
    expect(isSecondaryDestination(d)).toBe(false);
  });

  it('null (ruta desconocida, p. ej. /notifications) no es secundaria', () => {
    expect(isSecondaryDestination(null)).toBe(false);
  });
});

describe('getParentDestination (fallback sin llamador)', () => {
  it('issue -> Issues conservando repo', () => {
    expect(
      getParentDestination({ kind: 'issue', issueNumber: 123, repoId: 'r1' })
    ).toEqual({ kind: 'issues', repoId: 'r1' });
  });

  it('issue sin repo -> Issues sin repo', () => {
    const parent = getParentDestination({ kind: 'issue', issueNumber: 7 });
    expect(parent?.kind).toBe('issues');
    expect((parent as { repoId?: string }).repoId).toBeUndefined();
  });

  it.each([
    { kind: 'workspace', workspaceId: 'w1' },
    { kind: 'workspace', workspaceId: 'w1', hostId: 'h1' },
    { kind: 'pilot-report' },
    { kind: 'export' },
    { kind: 'source-control' },
    { kind: 'sprint' },
    { kind: 'sprint', repoId: 'r1' },
  ] as AppDestination[])('%j -> Dashboard', (d) => {
    expect(getParentDestination(d)).toEqual({ kind: 'dashboard' });
  });

  it('vscode -> su workspace (mismo host)', () => {
    expect(
      getParentDestination({
        kind: 'workspace-vscode',
        workspaceId: 'w1',
        hostId: 'h1',
      })
    ).toEqual({ kind: 'workspace', workspaceId: 'w1', hostId: 'h1' });
  });

  it.each(PRIMARY)('primaria %j no tiene padre', (d) => {
    expect(getParentDestination(d)).toBeNull();
  });
});
