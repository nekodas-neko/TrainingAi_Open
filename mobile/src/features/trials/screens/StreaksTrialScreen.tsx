import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Badge, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { goalsSpec, sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { STREAKS_SAYS, STREAK_DAYS, nutritionTargetsSpec, streakChips } from '../data/streaks-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: streak chips for hitting the protein target, sleeping 7 hours or more and hitting the steps
 * goal, over the last 30 days. Reads the year of body rows, the nights and the stored targets the
 * app already reads. Changes no score, plan, streak or achievement.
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
  // `measuredOverview: null` is the server saying its history read failed: a failure, never an empty history.
  const rows = body.data?.measuredOverview ?? null;
  const ready = !!rows && !!sleep.data && !!targets.data && !!goals.data;
  const result =
    rows && sleep.data && targets.data && goals.data
      ? streakChips({
          rows,
          nights: sleep.data,
          proteinTargetG: targets.data.proteinG,
          stepsGoal: goals.data.stepsGoal,
          stepsGoalType: goals.data.stepsGoalType as string | null | undefined,
          today,
        })
      : null;
  const shown = trialView({ gate, hasData: ready, loading: body.loading || sleep.loading || targets.loading || goals.loading, empty: false });
  const refresh = () => {
    body.refresh();
    sleep.refresh();
    targets.refresh();
    goals.refresh();
  };
  const refreshing = body.refreshing || sleep.refreshing || targets.refreshing || goals.refreshing;
  return (
    <PageLayout
      title="Streaks"
      subtitle={`Trial · last ${STREAK_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Streaks"
            busy={body.loading || sleep.loading || targets.loading || goals.loading}
            error={ready ? (body.error ?? sleep.error ?? targets.error ?? goals.error) : null}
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
              {result.chips.map((chip) => (
                <Card key={chip.key}>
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
                    {`Best in these ${STREAK_DAYS} days: ${plural(chip.best, 'day', 'days')} · ${plural(chip.hitDays, 'day', 'days')} hit. ${chip.rule}`}
                  </AppText>
                </Card>
              ))}
              {result.missing.map((entry) => (
                <Card key={entry.key}>
                  <AppText variant="heading">{entry.label}</AppText>
                  <AppText variant="caption" tone="muted">
                    {entry.reason}
                  </AppText>
                </Card>
              ))}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
