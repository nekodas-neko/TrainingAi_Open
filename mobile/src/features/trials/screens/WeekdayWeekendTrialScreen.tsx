import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ZERO_STEPS_RULE } from '../data/steps-sources';
import { MIN_DAYS, WEEK_NIGHTS_QUERY, metricLabel, sideText, weekCountedDaysSpec, weekdayWeekend } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: the last 8 weeks, weekdays beside weekends, for logged calories and protein, steps, sleep time and
 * bedtime. Read-only; it is a comparison, not a score, and nothing else in the app reads it.
 */
export function WeekdayWeekendTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('weekday-weekend', today);
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  // Every figure needs its read: one that failed is a failed screen, never an average of fewer sources.
  const rows = body.data?.measuredOverview;
  const result = counted.data && rows && sleep.data ? weekdayWeekend(today, timezone, counted.data, rows, sleep.data) : null;
  const busy = counted.loading || body.loading || sleep.loading;
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const refresh = () => {
    counted.refresh();
    body.refresh();
    sleep.refresh();
  };
  const refreshing = counted.refreshing || body.refreshing || sleep.refreshing;
  return (
    <PageLayout
      title="Weekday versus weekend"
      subtitle="Trial · last 8 weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Weekday versus weekend"
            busy={busy}
            error={result ? (counted.error ?? body.error ?? sleep.error) : null}
            onRetry={refresh}
          />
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
              {result.metrics.map((metric) => (
                <Card key={metric.key} accessible accessibilityLabel={metricLabel(metric)}>
                  <AppText variant="heading">{metric.label}</AppText>
                  <AppText variant="caption" tone="muted">{`Counted on ${metric.basis}.`}</AppText>
                  <Stack gap="xs">
                    {(['weekday', 'weekend'] as const).map((group) => (
                      <Stack key={group} direction="row" justify="space-between" align="center">
                        <AppText tone="muted">{group === 'weekday' ? 'Mon to Fri' : 'Sat and Sun'}</AppText>
                        <AppText style={{ fontVariant: ['tabular-nums'] }}>{sideText(metric, group)}</AppText>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">
                {`A group needs at least ${MIN_DAYS} days before its average shows. Calories and protein use only days marked complete. A night counts on the day you woke, with naps and nights marked partial left out. Today is left out. ${ZERO_STEPS_RULE} A comparison, not a score. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
