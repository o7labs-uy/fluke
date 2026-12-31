import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellSidebarPortal } from '@/shared/components/ui-new/shell/ShellSidebar';
import { useUiPreferencesStore } from '@/shared/stores/useUiPreferencesStore';
import { useWorkspaceContext } from '@/shared/hooks/useWorkspaceContext';
import { useAppNavigation } from '@/shared/hooks/useAppNavigation';
import { usePageTitle } from '@/shared/hooks/usePageTitle';
import { useIsMobile } from '@/shared/hooks/useIsMobile';
import { WorkspacesSidebarContainer } from './WorkspacesSidebarContainer';

/**
 * /workspaces with nothing selected: the list, opened from the rail. The
 * rail's Search item jumps to the first active workspace instead (it needs a
 * worktree); with none, there is nothing to search and it goes to Issues.
 */
export function WorkspacesLanding() {
  const { t } = useTranslation('common');
  usePageTitle(t('workspaces.title'));
  const isMobile = useIsMobile();
  const showList = useUiPreferencesStore(
    (s) => s.workspacesSidebarMode === 'workspaces'
  );
  const { activeWorkspaces, isWorkspacesListLoading } = useWorkspaceContext();
  const appNavigation = useAppNavigation();

  useEffect(() => {
    if (showList || isWorkspacesListLoading) return;
    if (activeWorkspaces.length > 0) {
      appNavigation.goToWorkspace(activeWorkspaces[0].id, { replace: true });
    } else {
      appNavigation.goToIssues(undefined, { replace: true });
    }
  }, [showList, isWorkspacesListLoading, activeWorkspaces, appNavigation]);

  if (!showList) return null;
  if (isMobile) return <WorkspacesSidebarContainer />;
  return (
    <>
      <ShellSidebarPortal>
        <WorkspacesSidebarContainer />
      </ShellSidebarPortal>
      {!isWorkspacesListLoading && (
        <p className="m-0 grid h-full place-items-center p-6 text-center text-sm text-normal">
          {t(
            activeWorkspaces.length > 0
              ? 'workspaces.selectToStart'
              : 'workspaces.noWorkspaces'
          )}
        </p>
      )}
    </>
  );
}
