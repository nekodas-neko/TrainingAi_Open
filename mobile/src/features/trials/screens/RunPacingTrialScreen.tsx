import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { MIN_PACING_KM, PACING_NOTE, PACING_RUNS, leftOutLines, pacingRunsSpec, runLine, runPacing, summary } from '../data/run-pacing';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the pace of the first and the second half of each of your last 20 runs of 3 km or more, the difference,
 * how many were faster in the second half and the medians, with each run's elevation gain beside it. Reads the runs
 * Race times reads; it labels no run good or bad and never adjusts a pace.
 */
export function RunPacingTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('run-pacing', today);
  const runs = useTrialResource(pacingRunsSpec, gate);
  const result = runs.data ? runPacing(runs.data.activityLogs, today) : null;
  const shown = trialView({ gate, hasData: !!result, loading: runs.loading, empty: !!result && result.considered === 0 });
  const total = result ? summary(result) : null;
  return (
    <PageLayout
      title="Run pacing"
      subtitle={`Trial · last ${PACING_RUNS} runs of ${MIN_PACING_KM} km or more`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Run pacing" busy={runs.loading} error={result ? runs.error : null} onRetry={runs.refresh} />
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
          ) : shown === 'failed' || !result || !total ? (
            <StateCard
              error
              title="Couldn’t load your runs"
              message="Check your connection and try again."
              action="Retry"
              loading={runs.refreshing}
              onAction={runs.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No run of 3 km or more yet" message="Record a run of at least 3 km in the last 90 days and the pace of its two halves shows here." />
          ) : (
            <>
              <GroupCard title="First half against second half" count={total.count} lines={total.lines} label={total.label} />
              {result.runs.length > 0 ? (
                <Card>
                  <AppText variant="heading">Each run</AppText>
                  <AppText variant="caption" tone="muted">Newest first</AppText>
                  <Stack gap="md">
                    {result.runs.map((run) => {
                      const line = runLine(run);
                      return (
                        <Stack key={line.key} gap="xs" accessible accessibilityLabel={line.label}>
                          <AppText variant="label">{line.title}</AppText>
                          {line.lines.map((text) => (
                            <AppText key={text} variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{text}</AppText>
                          ))}
                        </Stack>
                      );
                    })}
                  </Stack>
                </Card>
              ) : null}
              {leftOutLines(result).map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{PACING_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
