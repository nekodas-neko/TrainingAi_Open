import type { ReactNode } from 'react';
import { PageLayout, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { TrialGate } from '../data/trial-state';
import type { PartRead } from './Part';
import { ReadFailedCard } from './ReadFailedCard';
import { TrialOff } from './TrialOff';

/**
 * The page of a joined Trial (#4612): its header, its one refresh, and what shows when the Trial is off or its switch
 * could not be read. `reads` are only the ones on screen, so a refresh asks for nothing a closed tab holds.
 */
export function JoinedPage({
  title,
  subtitle,
  onBack,
  gate,
  retrySwitch,
  reads,
  offExtra,
  children,
}: {
  title: string;
  subtitle: string;
  onBack: () => void;
  gate: TrialGate;
  retrySwitch: () => void;
  reads: readonly PartRead[];
  /** What stays reachable with the Trial off, such as deleting something typed. */
  offExtra?: ReactNode;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const on = gate === 'on';
  const refresh = () => reads.forEach((read) => read.refresh());
  return (
    <PageLayout
      title={title}
      subtitle={subtitle}
      onBack={onBack}
      actions={
        on && reads.length > 0 ? (
          <StatusIndicator
            label={title}
            busy={reads.some((read) => read.loading)}
            error={reads.find((read) => read.data && read.error)?.error ?? null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={reads.some((read) => read.refreshing)} onRefresh={on && reads.length > 0 ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <>
              <TrialOff />
              {offExtra}
            </>
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title={`Couldn’t load ${title}`} onRetry={retrySwitch} />
          ) : (
            children
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
