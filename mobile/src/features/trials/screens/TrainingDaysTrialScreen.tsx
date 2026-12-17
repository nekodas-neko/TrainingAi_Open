import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { raceRunsSpec } from '../data/race-trial';
import { FLOOR_NOTE, HOW_DIFFERENT, dayLines, trainingDays, trainingLiftsSpec } from '../data/training-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { liftsWithin } from '../data/shared-reads';
import { WEEK_NIGHTS_QUERY, WINDOW_DAYS, ZERO_STEPS_RULE, weekCountedDaysSpec } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

/**
 * Trial: the last 8 weeks split into days you lifted or logged a run and days you did neither, with each group's
 * logged food, steps, sleep that night and next-morning HRV and resting heart rate. Read-only; a comparison.
 */
export function TrainingDaysTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('training-days', today);
  const lifts = useTrialResource(trainingLiftsSpec, gate);
  const runs = useTrialResource(raceRunsSpec, gate);
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  // Every figure needs its read: one that failed is a failed screen, never a comparison from fewer sources.
  const rows = body.data?.measuredOverview;
  const result =
    lifts.data && runs.data && counted.data && rows && sleep.data
      ? trainingDays(today, liftsWithin(lifts.data.sessions, today, WINDOW_DAYS), runs.data.activityLogs, counted.data, rows, sleep.data)
      : null;
  const reads = [lifts, runs, counted, body, sleep];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  return (
    <PageLayout
      title="Training days versus rest days"
      subtitle="Trial · last 8 weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Training days versus rest days" busy={busy} error={result ? error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load your weeks"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(result.from, 'short')} to ${formatDateDisplay(result.to, 'short')}`}</AppText>
                <AppText variant="heading">{result.sentence}</AppText>
              </Card>
              {result.groups.map((g) => {
                const b = dayLines(g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'day', 'days')} lines={b.lines} label={b.label} />;
              })}
              <AppText variant="caption" tone="muted">{`${FLOOR_NOTE} ${ZERO_STEPS_RULE} ${HOW_DIFFERENT}`}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
