import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, ProgressBar, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { behaviourDaysSpec } from '../data/behaviour-trial';
import { COVERAGE_NOTE, NOT_COUNTED, coverage, coverageRange } from '../data/coverage';
import { trainingLiftsSpec } from '../data/training-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { liftsWithin } from '../data/shared-reads';
import { WEEK_NIGHTS_QUERY, WINDOW_DAYS, weekCountedDaysSpec } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

/**
 * Trial: for the last 30 days, how many days have each input the other Trials lean on, as a count and a bar, with
 * the Trials that need it and whether it has the days they ask for. Counts only; the bars are all one colour.
 */
export function DataCoverageTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('data-coverage', today);
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const checkins = useTrialResource(behaviourDaysSpec, gate);
  const lifts = useTrialResource(trainingLiftsSpec, gate);
  const reads = [counted, body, sleep, checkins, lifts];
  const rows = body.data?.measuredOverview;
  // Every count needs its read: one that failed is a failed screen, never a count of fewer sources.
  const result =
    counted.data && rows && sleep.data && checkins.data && lifts.data
      ? coverage(today, { counted: counted.data, body: rows, nights: sleep.data, checkins: checkins.data.days, lifts: liftsWithin(lifts.data.sessions, today, WINDOW_DAYS), server: checkins.data.coverage })
      : null;
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const { from, to } = coverageRange(today);
  return (
    <PageLayout
      title="Data coverage"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Data coverage" busy={busy} error={result ? error : null} onRetry={refresh} /> : undefined}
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
              title="Couldn’t load your days"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(from, 'short')} to ${formatDateDisplay(to, 'short')}`}</AppText>
              {result.map((row) => (
                <Card key={row.key} accessible accessibilityLabel={row.spoken}>
                  <AppText variant="heading">{row.label}</AppText>
                  <Stack direction="row" justify="space-between" align="center">
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.text}</AppText>
                  </Stack>
                  <ProgressBar value={row.share} />
                  <Stack gap="xs">
                    {row.lines.map((line) => (
                      <AppText key={line} variant="caption" tone="muted">{line}</AppText>
                    ))}
                  </Stack>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">
                {result.some((row) => row.key === 'morning') ? COVERAGE_NOTE : `${NOT_COUNTED} ${COVERAGE_NOTE}`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
