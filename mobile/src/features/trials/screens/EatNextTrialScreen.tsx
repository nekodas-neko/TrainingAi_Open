import { useEffect } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { energySpec } from '../../health/data/models';
import { useNutritionSelector, useNutritionStore } from '../../nutrition/data/NutritionProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FigureRow } from '../components/FigureRow';
import { InlineRetry } from '../components/InlineRetry';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { FOOD_GAP_NOTE, gapLine, gapRows, proteinGap, usualFoodsSpec } from '../data/food-gap';
import { PRE_SESSION_EMPTY, PRE_SESSION_NOTE, foodLine, preSessionFoodsSpec, preSessionNotes } from '../data/pre-session-foods';
import { stillReading, storeFailed, storeStillReading } from '../data/read-finished';
import { refreshAll } from '../data/refresh-all';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the protein still to go today, the foods you log that come closest to it, and what you usually ate before the
 * next planned session. Read-only: nothing is logged from here and nothing is advised. Each part fails on its own.
 */
export function EatNextTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone, catalog } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('eat-next', today);
  // The next session is the catalog's recommendation, by id: its name is the person's own.
  const next = catalog && !catalog.recommendation.isRestDay ? catalog.program?.sessions.find((s) => s.id === catalog.recommendation.sessionId) : undefined;
  const usual = useTrialResource(usualFoodsSpec, gate);
  // The same two reads the Nutrition day card uses for its protein figure: the energy read's scaled target and the store's day.
  const energy = useTrialResource(energySpec(today), gate);
  const before = useTrialResource(preSessionFoodsSpec(next?.id ?? ''), next ? gate : 'loading');
  const store = useNutritionStore();
  const nutrition = useNutritionSelector((state) => state);
  useEffect(() => {
    if (gate === 'on') void store?.refreshAll(today);
  }, [gate, store, today]);
  const scaled = energy.data?.date === today ? (energy.data.macroTargets?.scaled.proteinG ?? null) : null;
  const gap = proteinGap(nutrition, today, scaled);
  const rows = usual.data && gap.kind === 'gap' ? gapRows(usual.data, gap.toGoG) : [];
  const reads = next ? [usual, energy, before] : [usual, energy];
  const busy = reads.some((read) => read.loading);
  const refreshing = reads.some((read) => read.refreshing);
  const refreshReads = refreshAll(...reads);
  const refresh = () => {
    refreshReads();
    if (store) void store.refreshAll(today, true);
  };
  const waiting = <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />;
  // "Could not be read" and "no target" wait for their reads to finish: today's log, the stored target, the scaled one (#4612).
  const logReading = storeStillReading(nutrition, `logs:${today}`, gap.kind !== 'unread');
  const targetReading = gap.kind === 'no-target' && (storeStillReading(nutrition, 'targets', nutrition.loaded.includes('targets')) || stillReading(energy));
  // A store that would not open has no log to wait for: it says so, with a retry.
  const unopened = storeFailed(nutrition);
  const protein = unopened
    ? gapLine(gap)
    : !nutrition.ready || (gap.kind === 'unread' && (logReading || stillReading(energy)))
      ? 'Reading today’s food log…'
      : targetReading
        ? 'Reading your protein target…'
        : gapLine(gap);
  // Every read failed: one card says so, in place of a failed line in each.
  const nothingRead = gate === 'failed' || (!!next && reads.every((read) => !read.data && !!read.error));

  function foodsYouLog() {
    if (gap.kind !== 'gap') return null;
    return (
      <Card>
        <AppText variant="heading">From foods you log</AppText>
        {!usual.data ? (
          usual.error ? <InlineRetry failure={usual.error} message="Couldn’t load your foods." onRetry={usual.refresh} what="foods you log" /> : waiting
        ) : rows.length === 0 ? (
          <AppText tone="muted">No food or saved meal you have logged at least twice has protein in its usual portion yet.</AppText>
        ) : (
          rows.map((row) => (
            <AppText key={row.key} accessible accessibilityLabel={row.spoken} style={{ fontVariant: ['tabular-nums'] }}>
              {row.text}
            </AppText>
          ))
        )}
      </Card>
    );
  }

  function beforeSession() {
    const answer = before.data;
    return (
      <Card>
        <AppText variant="heading">{next ? `Before ${next.name}, you usually eat` : 'Before your next session'}</AppText>
        {!catalog ? (
          waiting
        ) : !next ? (
          <AppText tone="muted">No session planned. When a program session is next, the foods you ate before its last workouts show here.</AppText>
        ) : !answer ? (
          before.error ? <InlineRetry failure={before.error} message="Couldn’t load what you ate before it." onRetry={before.refresh} what="food before your session" /> : waiting
        ) : answer.workouts === 0 ? (
          <AppText tone="muted">{PRE_SESSION_EMPTY(next.name)}</AppText>
        ) : (
          <>
            <AppText variant="caption" tone="muted">{answer.workouts === 1 ? 'From your last workout of it' : `From your last ${answer.workouts} workouts of it`}</AppText>
            <Stack gap="md">
              {answer.foods.map((food, index) => {
                const line = foodLine(food, answer.workouts, index);
                return <FigureRow key={`before:${line.key}`} title={line.name} lines={line.lines} label={`Food ${index + 1} of ${answer.foods.length}. ${line.label}`} />;
              })}
            </Stack>
            {preSessionNotes(answer).map((line) => (
              <AppText key={line} tone="muted">{line}</AppText>
            ))}
          </>
        )}
      </Card>
    );
  }

  return (
    <PageLayout
      title="What to eat next"
      subtitle="Trial · today and your next session"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What to eat next" busy={busy} error={reads.find((read) => read.data && read.error)?.error ?? null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : nothingRead ? (
            <ReadFailedCard failure={reads.map((read) => read.error)} title="Couldn’t load your foods" loading={refreshing} onRetry={refresh} />
          ) : (
            <>
              {/* One TalkBack stop, except when it holds the Retry, which has to be reached on its own. */}
              <Card accessible={!unopened} accessibilityLabel={unopened ? undefined : `Protein to go today. ${protein}`}>
                <Stack gap="xs">
                  <AppText variant="heading">Protein to go today</AppText>
                  {unopened ? (
                    <InlineRetry failure={Object.values(nutrition.errors)} message={protein} what="today’s food log" onRetry={() => void store?.refreshAll(today, true)} />
                  ) : (
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{protein}</AppText>
                  )}
                </Stack>
              </Card>
              {foodsYouLog()}
              {beforeSession()}
              <AppText variant="caption" tone="muted">{`${FOOD_GAP_NOTE} ${PRE_SESSION_NOTE}`}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
