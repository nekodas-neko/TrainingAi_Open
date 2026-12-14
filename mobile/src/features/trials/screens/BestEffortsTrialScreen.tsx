import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { BEST_EFFORT_DAYS, BEST_EFFORT_NOTE, NO_EFFORT_MESSAGE, bestEffortRunsSpec, ladder } from '../data/best-efforts';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: your fastest 1 km and 5 km inside a run, as the bests set over the last 90 days, each with its date and
 * run. Reads the runs Race times reads; shows what was achieved, never a prediction.
 */
export function BestEffortsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('best-efforts', today);
  const runs = useTrialResource(bestEffortRunsSpec, gate);
  const rungs = runs.data ? ladder(runs.data.activityLogs, today) : null;
  const shown = trialView({ gate, hasData: !!rungs, loading: runs.loading, empty: false });
  const none = !!rungs && rungs.every((rung) => rung.efforts === 0);
  return (
    <PageLayout
      title="Best efforts"
      subtitle={`Trial · last ${BEST_EFFORT_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Best efforts" busy={runs.loading} error={rungs ? runs.error : null} onRetry={runs.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={runs.refreshing} onRefresh={gate === 'on' ? runs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !rungs ? (
            <StateCard
              error
              title="Couldn’t load your runs"
              message="Check your connection and try again."
              action="Retry"
              loading={runs.refreshing}
              onAction={runs.refresh}
            />
          ) : none ? (
            <StateCard title="No recorded efforts" message={NO_EFFORT_MESSAGE} />
          ) : (
            <>
              {rungs.map((rung) => (
                <GroupCard key={rung.key} title={rung.label} count={rung.count} lines={rung.lines} label={rung.spoken} />
              ))}
              <AppText variant="caption" tone="muted">
                {BEST_EFFORT_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
