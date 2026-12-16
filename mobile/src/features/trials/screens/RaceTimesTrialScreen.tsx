import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { RACE_DAYS, RACE_METHOD, raceRunsSpec, raceTimes } from '../data/race-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ComparisonLines } from '../components/ComparisonLines';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: predicted 5 km, 10 km and half-marathon times and the pace for each training zone, from the
 * best run of the last 90 days. The formulas are the app's own (`health/vdot.ts`); this only reads them.
 */
export function RaceTimesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('race-times', today);
  const runs = useTrialResource(raceRunsSpec, gate);
  const result = runs.data ? raceTimes(runs.data.activityLogs, today) : null;
  const shown = trialView({ gate, hasData: !!runs.data, loading: runs.loading, empty: false });
  return (
    <PageLayout
      title="Race times and paces"
      subtitle={`Trial · last ${RACE_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Race times and paces" busy={runs.loading} error={runs.data ? runs.error : null} onRetry={runs.refresh} />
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
          ) : shown === 'failed' || !result ? (
            <StateCard
              error
              title="Couldn’t load your runs"
              message="Check your connection and try again."
              action="Retry"
              loading={runs.refreshing}
              onAction={runs.refresh}
            />
          ) : result.kind === 'none' ? (
            <StateCard title="No recent run" message={result.message} />
          ) : (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">
                  Best recent run
                </AppText>
                <AppText variant="heading">{result.runText}</AppText>
                <AppText variant="caption" tone="muted">
                  {formatDateDisplay(result.run.date, 'short')}
                </AppText>
                {result.skippedNote ? (
                  <AppText variant="caption" tone="muted">
                    {result.skippedNote}
                  </AppText>
                ) : null}
              </Card>
              <Card>
                <AppText variant="heading">Predicted race times</AppText>
                <ComparisonLines lines={result.races.map((race) => ({ label: race.label, text: `${race.time} · ${race.pace}` }))} />
              </Card>
              <Card>
                <AppText variant="heading">Pace by training zone</AppText>
                <ComparisonLines lines={result.zones.map((zone) => ({ label: `${zone.label} · ${zone.effort}`, text: zone.pace }))} />
              </Card>
              <AppText variant="caption" tone="muted">
                {RACE_METHOD}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
