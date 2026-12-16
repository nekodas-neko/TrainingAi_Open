import type { PropsWithChildren } from 'react';
import { PageLayout, Stack, StateCard, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { trialByScreen } from '../registry';
import { useTrials } from '../data/useTrials';
import { STORED_FAILED_MESSAGE, STORED_FAILED_TITLE } from '../data/stored-read';

/**
 * The one place a Trial's screen learns that the hub's switches could not be read on a first visit (#4827).
 * Every screen asks `useTrialGate`, which reads `loading` until the switches arrive; with nothing held and the
 * read failed it would wait forever. The host puts this around each Trial's screen: in that case the person
 * sees the shared failed card with Retry (the hub's own), and nothing is written. Anything else draws the screen.
 */
function SwitchGuard({ name, onBack, children }: PropsWithChildren<{ name: string; onBack: () => void }>) {
  const { theme } = useTheme();
  const { state, readFailed, retry } = useTrials();
  if (state || !readFailed) return <>{children}</>;
  return (
    <PageLayout title={name} subtitle="Trial" onBack={onBack}>
      <TabPanel>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          <StateCard error title={STORED_FAILED_TITLE} message={STORED_FAILED_MESSAGE} action="Retry" onAction={retry} />
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

/** Around a screen of the host: a Trial's own screen gets the guard, any other screen is returned as it is. */
export function TrialSwitchGuard({ screen, onBack, children }: PropsWithChildren<{ screen: string; onBack: () => void }>) {
  const trial = trialByScreen(screen);
  if (!trial) return <>{children}</>;
  return (
    <SwitchGuard name={trial.name} onBack={onBack}>
      {children}
    </SwitchGuard>
  );
}
