import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { EatingWindowStrip } from '../components/EatingWindowStrip';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { cards, coverageLines, eatingWindow, eatingWindowSpec } from '../data/eating-window';
import { trainingLiftsSpec } from '../data/training-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { liftsWithin } from '../data/shared-reads';
import { WINDOW_DAYS, weekCountedDaysSpec } from '../data/weekday-weekend';

/**
 * Trial: for the last 30 days marked complete, the time of the first and the last food, the gap between them and their
 * medians, split into lifting days and other days, and a strip of the windows. Read-only; it describes and advises nothing.
 */
export function EatingWindowTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('eating-window', today);
  const eaten = useTrialResource(eatingWindowSpec, gate);
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const lifts = useTrialResource(trainingLiftsSpec, gate);
  const reads = [eaten, counted, lifts];
  // Every figure needs its read: one that failed is a failed screen, never a window from fewer sources.
  const result =
    eaten.data && counted.data && lifts.data
      ? eatingWindow(today, timezone, eaten.data.days, counted.data, liftsWithin(lifts.data.sessions, today, WINDOW_DAYS).map((s) => s.date))
      : null;
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  return (
    <PageLayout
      title="Eating window"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Eating window" busy={busy} error={result ? error : null} onRetry={refresh} /> : undefined}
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
              title="Couldn’t load your meal times"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(result.from, 'short')} to ${formatDateDisplay(result.to, 'short')}`}</AppText>
              {cards(result).map((c) => (
                <GroupCard key={c.key} title={c.title} count={c.count} lines={c.lines} label={c.label} />
              ))}
              {result.days.length > 0 ? <EatingWindowStrip days={result.days} /> : null}
              {coverageLines(result).map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">
                {`The times are when you ate, as the app stores them for each meal, in your own time zone. Only days you marked complete count. A median needs at least 5 days before it is shown. This describes your days; it is not a target. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
