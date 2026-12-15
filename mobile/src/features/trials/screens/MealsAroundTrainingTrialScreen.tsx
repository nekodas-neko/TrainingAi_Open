import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { TIMING_LINE, WINDOW_DAYS, mealLeftOutLines, mealSessionsSpec, mealsAround, medianCards, sessionLabel, sessionLines, sessionTitle } from '../data/meal-sessions';
import { countedReadSpec, countedWithin } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: over the last 30 days of lifting sessions on days the food log was marked complete, the median minutes from
 * the last food to the start, from the end to the next food, and the protein in the 3 hours after, with a list of the sessions.
 */
export function MealsAroundTrainingTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('meals-around-training', today);
  const sessions = useTrialResource(mealSessionsSpec, gate);
  const counted = useTrialResource(countedReadSpec(today), gate);
  // Both reads are needed: sessions without the counted days would count days that were never fully logged.
  const result = sessions.data && counted.data ? mealsAround(sessions.data.sessions, countedWithin(counted.data, today, WINDOW_DAYS), today, timezone) : null;
  const busy = sessions.loading || counted.loading;
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: !!result && result.rows.length === 0 && mealLeftOutLines(result).length === 0 });
  const leftOut = result ? mealLeftOutLines(result) : [];
  const refresh = () => {
    sessions.refresh();
    counted.refresh();
  };
  return (
    <PageLayout
      title="Meals around training"
      subtitle={`Trial · last ${WINDOW_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Meals around training" busy={busy} error={result ? (sessions.error ?? counted.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={sessions.refreshing || counted.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load your sessions"
              message="Check your connection and try again."
              action="Retry"
              loading={sessions.refreshing || counted.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No lifting session yet" message="Once you log a lifting session, the food around it shows here." />
          ) : (
            <>
              {medianCards(result).map((c) => (
                <GroupCard key={c.key} title={c.title} count={c.count} lines={[c.value]} label={c.label} />
              ))}
              <AppText>{TIMING_LINE}</AppText>
              {result.rows.map((row) => (
                <GroupCard key={`${row.date}:${row.start}`} title={sessionTitle(row)} count="1 session" lines={sessionLines(row)} label={sessionLabel(row)} />
              ))}
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">
                {`Only days the food log was marked complete count. A food is the last or next food only within 12 hours, at the time you ate it. A median needs at least 5 sessions before it is shown. This shows what happened, not what causes it. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
