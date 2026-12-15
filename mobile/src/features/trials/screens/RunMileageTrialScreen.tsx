import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { MILEAGE_NOTE, MILEAGE_WEEKS, mileageRunsSpec, mileageSummary, weekRow, weeklyMileage } from '../data/run-mileage';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: kilometres, runs and longest run for each of the last 12 weeks, Monday to Sunday, with the change
 * from the week before. Reads the runs Race times reads; nothing is saved or sent.
 */
export function RunMileageTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('run-mileage', today);
  const runs = useTrialResource(mileageRunsSpec, gate);
  const weeks = runs.data ? weeklyMileage(runs.data.activityLogs, today) : null;
  const anyRun = !!weeks && weeks.some((week) => week.runs > 0);
  const shown = trialView({ gate, hasData: !!weeks, loading: runs.loading, empty: !!weeks && !anyRun });
  return (
    <PageLayout
      title="Weekly run mileage"
      subtitle={`Trial · last ${MILEAGE_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Weekly run mileage" busy={runs.loading} error={weeks ? runs.error : null} onRetry={runs.refresh} />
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
          ) : shown === 'failed' || !weeks ? (
            <StateCard
              error
              title="Couldn’t load your runs"
              message="Check your connection and try again."
              action="Retry"
              loading={runs.refreshing}
              onAction={runs.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No run in the last 12 weeks" message="Record a run, or let one sync in, and each week’s distance shows here." />
          ) : (
            <>
              <Card accessible accessibilityLabel={mileageSummary(weeks)}>
                <AppText variant="heading">{mileageSummary(weeks)}</AppText>
              </Card>
              {weeks.map((week, index) => {
                const row = weekRow(week, index === 0);
                return (
                  <Card key={row.key} accessible accessibilityLabel={row.label}>
                    <AppText variant="label">{row.title}</AppText>
                    <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{row.figures}</AppText>
                    {row.change ? (
                      <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>{row.change}</AppText>
                    ) : null}
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">{MILEAGE_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
