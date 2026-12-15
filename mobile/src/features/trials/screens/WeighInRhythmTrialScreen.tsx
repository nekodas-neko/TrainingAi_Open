import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { liftsWithin } from '../data/shared-reads';
import { RHYTHM_LIFT_DAYS, RHYTHM_NOTE, dayBeforeLines, leftOutText, rhythmLiftsSpec, swingLines, weekdayLines, weighInRhythm } from '../data/weigh-in-rhythm';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';

/**
 * Trial: each weigh-in of the last 8 whole weeks as its difference from that week's average, by weekday and by whether
 * the day before was a lifting day, with the typical day-to-day swing. Your own noise, not a trend; read-only.
 */
export function WeighInRhythmTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('weigh-in-rhythm', today);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const lifts = useTrialResource(rhythmLiftsSpec, gate);
  // Both reads are needed: one that failed is a failed screen, never a comparison from fewer sources.
  const rows = body.data?.measuredOverview;
  const result = rows && lifts.data ? weighInRhythm(today, rows, liftsWithin(lifts.data.sessions, today, RHYTHM_LIFT_DAYS)) : null;
  const reads = [body, lifts];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: !!result && result.weighIns === 0 });
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const skipped = result ? leftOutText(result) : null;
  return (
    <PageLayout
      title="Weigh-in rhythm"
      subtitle="Trial · last 8 whole weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Weigh-in rhythm" busy={busy} error={result ? error : null} onRetry={refresh} /> : undefined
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
              title="Couldn’t load your weigh-ins"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No weigh-ins in these weeks" message="Weigh in on a few days a week and how each day sits against your week shows here." />
          ) : (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(result.from, 'short')} to ${formatDateDisplay(result.to, 'short')}`}</AppText>
                <AppText variant="heading">{`${plural(result.weighIns, 'weighed day', 'weighed days')} in 8 weeks`}</AppText>
                <AppText tone="muted">Your own day-to-day noise, not a trend.</AppText>
              </Card>
              {[weekdayLines(result), dayBeforeLines(result), swingLines(result.swing)].map((g) => (
                <GroupCard key={g.title} title={g.title} count={g.count} lines={g.lines} label={g.label} />
              ))}
              {skipped ? <AppText tone="muted">{skipped}</AppText> : null}
              <AppText variant="caption" tone="muted">{RHYTHM_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
