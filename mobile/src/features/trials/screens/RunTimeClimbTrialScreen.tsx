import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { TIME_CLIMB_NOTE, TIME_CLIMB_WEEKS, timeClimbRow, timeClimbRunsSpec, timeClimbSummary, weeklyTimeClimb } from '../data/run-time-climb';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the time on the run and the climb for each of the last 12 weeks, Monday to Sunday. Reads the runs
 * Weekly run mileage reads; nothing is saved or sent.
 */
export function RunTimeClimbTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('run-time-climb', today);
  const runs = useTrialResource(timeClimbRunsSpec, gate);
  const weeks = runs.data ? weeklyTimeClimb(runs.data.activityLogs, today) : null;
  const anyRun = !!weeks && weeks.some((week) => week.runs > 0);
  const shown = trialView({ gate, hasData: !!weeks, loading: runs.loading, empty: !!weeks && !anyRun });
  return (
    <PageLayout
      title="Weekly time and climb"
      subtitle={`Trial · last ${TIME_CLIMB_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Weekly time and climb" busy={runs.loading} error={weeks ? runs.error : null} onRetry={runs.refresh} />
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
            <StateCard title="No run in the last 12 weeks" message="Record a run, or let one sync in, and each week’s time and climb show here." />
          ) : (
            <>
              <Card accessible accessibilityLabel={timeClimbSummary(weeks)}>
                <AppText variant="heading">{timeClimbSummary(weeks)}</AppText>
              </Card>
              {weeks.map((week, index) => {
                const row = timeClimbRow(week, index === 0);
                return (
                  <Card key={row.key} accessible accessibilityLabel={row.label}>
                    <AppText variant="label">{row.title}</AppText>
                    {row.lines.map((line) => (
                      <AppText key={line} variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{line}</AppText>
                    ))}
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">{TIME_CLIMB_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
