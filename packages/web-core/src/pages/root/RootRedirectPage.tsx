import { useEffect } from 'react';
import { useUserSystem } from '@/shared/hooks/useUserSystem';
import { LoadingScreen } from '@/shared/components/LoadingScreen';
import { useAppNavigation } from '@/shared/hooks/useAppNavigation';

export function RootRedirectPage() {
  const { config, loading } = useUserSystem();
  const appNavigation = useAppNavigation();

  useEffect(() => {
    if (loading || !config) {
      return;
    }

    if (!config.remote_onboarding_acknowledged) {
      appNavigation.goToOnboarding({ replace: true });
      return;
    }

    appNavigation.goToDashboard({ replace: true });
  }, [appNavigation, config, loading]);

  return <LoadingScreen />;
}
