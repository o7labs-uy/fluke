// #852 — clasificación primaria/secundaria de destinos y su "padre" por
// sección (fallback de la flecha de back cuando no hay llamador). Ver
// design/SHELL-SPEC.md (pila de navegación).
import type { AppDestination } from '../routes/appNavigation';

/** Pantallas raíz: se abren desde el rail (o su búsqueda). Nunca tienen flecha. */
export function isPrimaryDestination(
  destination: AppDestination | null
): boolean {
  switch (destination?.kind) {
    case 'dashboard':
    case 'fluke':
    case 'issues':
    case 'workers':
    case 'ci-pipelines':
    case 'workspaces':
      return true;
    default:
      return false;
  }
}

/** Pantallas que se alcanzan desde otra y muestran la flecha de back. */
export function isSecondaryDestination(
  destination: AppDestination | null
): boolean {
  switch (destination?.kind) {
    case 'issue':
    case 'workspace':
    case 'workspace-vscode':
    case 'pilot-report':
    case 'export':
    case 'source-control':
    case 'sprint':
      return true;
    default:
      return false;
  }
}

/** Destino al que lleva la flecha cuando no hay llamador. Null si no aplica. */
export function getParentDestination(
  destination: AppDestination | null
): AppDestination | null {
  if (!destination) return null;
  switch (destination.kind) {
    case 'issue':
      return {
        kind: 'issues',
        ...(destination.repoId ? { repoId: destination.repoId } : {}),
      };
    case 'workspace-vscode':
      return {
        kind: 'workspace',
        workspaceId: destination.workspaceId,
        ...(destination.hostId ? { hostId: destination.hostId } : {}),
      };
    case 'workspace':
    case 'pilot-report':
    case 'export':
    case 'source-control':
    case 'sprint':
      return { kind: 'dashboard' };
    default:
      return null;
  }
}
