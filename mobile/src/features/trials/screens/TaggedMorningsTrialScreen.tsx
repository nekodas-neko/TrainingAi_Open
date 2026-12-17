import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { behaviourDaysSpec } from '../data/behaviour-trial';
import { refreshAll } from '../data/refresh-all';
import { TAGGED_NOTE, leftOutLines, tagLines, tagView } from '../data/tagged-mornings';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

/**
 * Trial: the mornings you ticked "Alcohol last night" or "Travel / poor sleep environment", set beside the other
 * mornings that had a check-in, by median. The tags stay on this phone and are in no share text. It gives no cause,
 * leaves "Feeling sick" out, and changes no score.
 */
export function TaggedMorningsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('tagged-mornings', today);
  const days = useTrialResource(behaviourDaysSpec, gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no readings.
  const history = body.data?.measuredOverview ?? null;
  const view = days.data && history ? tagView(days.data.days, history, sleep.data ?? null) : null;
  const none = !!view && view.comparisons.every((c) => c.tagged === 0);
  const busy = days.loading || body.loading;
  const shown = trialView({ gate, hasData: !!view, loading: busy, empty: none });
  const leftOut = view ? leftOutLines(view) : [];
  const refresh = refreshAll(days, body, sleep);
  return (
    <PageLayout
      title="Mornings after a tag"
      subtitle="Trial · last 90 days"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Mornings after a tag" busy={busy} error={view ? (days.error ?? body.error) : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={days.refreshing || body.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !view ? (
            <StateCard
              error
              title="Couldn’t load your mornings"
              message="Check your connection and try again."
              action="Retry"
              loading={days.refreshing || body.refreshing}
              onAction={refresh}
            />
          ) : none ? (
            <>
              <StateCard title="No tagged mornings yet" message="Once you have ticked “Alcohol last night” or “Travel / poor sleep environment” in the morning check-in, those mornings are set beside the others here." />
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
            </>
          ) : (
            <>
              {view.comparisons.map((c) => {
                const lines = tagLines(c);
                return <GroupCard key={c.tag} title={lines.title} count={lines.count} lines={lines.lines} label={lines.label} />;
              })}
              {sleep.error && !sleep.data ? <InlineRetry message="Couldn’t load your sleep, so time asleep is missing." onRetry={sleep.refresh} what="sleep for mornings after a tag" /> : null}
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{TAGGED_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
