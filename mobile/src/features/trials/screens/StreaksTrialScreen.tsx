import { todayInTz } from '@trainingai/shared/date-utils';
import { spokenCard } from '../data/spoken';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Badge, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { activityHistorySpec, goalsSpec, sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { weeklySpec } from '../../nutrition/data/models';
import { STREAKS_SAYS, nutritionTargetsSpec, streakChips, type StreakRead } from '../data/streaks-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: streak chips for hitting the protein target, sleeping 7 hours or more and hitting the steps
 * goal. Reads the year of body rows, the week of food logs, the activity logs, the nights and the stored
 * targets the app already reads. Changes no score, plan, streak or achievement.
 */
export function StreaksTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('streaks', today);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const targets = useTrialResource(nutritionTargetsSpec, gate);
  const goals = useTrialResource(goalsSpec, gate);
  const food = useTrialResource(weeklySpec, gate);
  const activity = useTrialResource(activityHistorySpec, gate);
  // `measuredOverview: null` is the server saying its history read failed: a failure, never an empty history.
  const rows = body.data?.measuredOverview ?? null;
  const reads = { rows: body, sleep, targets, goals, food, activity } as const;
  const waiting = Object.values(reads).some((read) => !read.data && read.loading);
  // A read that failed hides only the streaks that need it; the rest still draw.
  const failed = (Object.keys(reads) as StreakRead[]).filter((name) => (name === 'rows' ? !rows : !reads[name].data));
  const result = waiting
    ? null
    : streakChips({
        rows: rows ?? [],
        failed,
        foodDays: food.data ?? [],
        activities: activity.data?.activityLogs ?? [],
        nights: sleep.data ?? [],
        proteinTargetG: targets.data?.proteinG,
        stepsGoal: goals.data?.stepsGoal,
        stepsGoalType: goals.data?.stepsGoalType as string | null | undefined,
        today,
      });
  // Every streak unavailable is still an answer: the reasons say why, so it is not "couldn’t load" (#4824).
  const ready = !!result && (result.chips.length > 0 || result.missing.length > 0);
  const shown = trialView({ gate, hasData: ready, loading: waiting, empty: false });
  const refresh = () => {
    body.refresh();
    sleep.refresh();
    targets.refresh();
    goals.refresh();
    food.refresh();
    activity.refresh();
  };
  const refreshing = body.refreshing || sleep.refreshing || targets.refreshing || goals.refreshing || food.refreshing || activity.refreshing;
  return (
    <PageLayout
      title="Streaks beyond lifting"
      subtitle="Trial · calendar days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Streaks beyond lifting"
            busy={body.loading || sleep.loading || targets.loading || goals.loading || food.loading || activity.loading}
            error={ready ? (body.error ?? sleep.error ?? targets.error ?? goals.error ?? food.error ?? activity.error) : null}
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
              title="Couldn’t load your streaks"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <AppText tone="muted">{STREAKS_SAYS}</AppText>
              {result.chips.map((chip) => {
                const rule = `Best: ${plural(chip.best, 'day', 'days')}. Hit on ${chip.hitDays} of the last ${chip.windowDays} days. A missed day inside the allowance still counts toward the streak. ${chip.rule}`;
                return (
                <Card
                  key={chip.key}
                  accessible
                  accessibilityLabel={spokenCard(`${chip.label}${chip.state === 'paused' ? ', paused' : ''}`, plural(chip.current, 'day', 'days'), chip.status, rule)}
                >
                  <Stack direction="row" align="center" justify="space-between">
                    <AppText variant="heading">{chip.label}</AppText>
                    {chip.state === 'paused' && <Badge label="Paused" />}
                  </Stack>
                  <AppText variant="score" style={{ fontVariant: ['tabular-nums'] }}>
                    {plural(chip.current, 'day', 'days')}
                  </AppText>
                  <AppText variant="label" tone={chip.state === 'reset' || chip.state === 'none' ? 'muted' : undefined}>
                    {chip.status}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {rule}
                  </AppText>
                </Card>
                );
              })}
              {result.missing.map((entry) => (
                <Card key={entry.key} accessible accessibilityLabel={spokenCard(entry.label, entry.reason)}>
                  <AppText variant="heading">{entry.label}</AppText>
                  <AppText variant="caption" tone="muted">
                    {entry.reason}
                  </AppText>
                </Card>
              ))}
              {failed.length > 0 ? <InlineRetry message="Some of what streaks need could not be read." onRetry={refresh} what="streaks" /> : null}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
