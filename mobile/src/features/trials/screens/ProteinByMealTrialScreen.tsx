import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  BarChart,
  Card,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { coreSpecs, foodLogsSpec } from '../../nutrition/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  PROTEIN_THRESHOLD_MAX,
  mealRowText,
  parseThreshold,
  proteinView,
  reachedAmount,
  reachedText,
  weekDates,
  type SlotRow,
} from '../data/protein-meals';
import { trialView } from '../data/trial-state';
import { useProteinThreshold } from '../data/useProteinThreshold';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: protein per meal, today and over the last seven days, from the food logs the app already reads,
 * with a threshold the person sets and how many meals reached it. There is no default threshold, and
 * nothing here advises on one.
 */
export function ProteinByMealTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('protein-by-meal', today);
  const threshold = useProteinThreshold();
  const [draft, setDraft] = useState('');
  const dates = weekDates(today);
  const meals = useTrialResource(coreSpecs.mealTypes, gate);
  // One read per day of the week; a fixed seven, so the hooks never change in number.
  const d0 = useTrialResource(foodLogsSpec(dates[0]), gate);
  const d1 = useTrialResource(foodLogsSpec(dates[1]), gate);
  const d2 = useTrialResource(foodLogsSpec(dates[2]), gate);
  const d3 = useTrialResource(foodLogsSpec(dates[3]), gate);
  const d4 = useTrialResource(foodLogsSpec(dates[4]), gate);
  const d5 = useTrialResource(foodLogsSpec(dates[5]), gate);
  const d6 = useTrialResource(foodLogsSpec(dates[6]), gate);
  const reads = [d0, d1, d2, d3, d4, d5, d6];
  const view = meals.data
    ? proteinView(
        meals.data,
        reads.map((read, i) => ({ date: dates[i], logs: read.data ?? null })),
        today,
        threshold.grams,
      )
    : null;
  const busy = meals.loading || reads.some((read) => read.loading);
  const todayRead = d6;
  const shown = trialView({
    gate,
    // The meal list and at least one day are enough to show; a day that failed is named on its card.
    hasData: !!view && reads.some((read) => !!read.data),
    loading: busy,
    empty: !!view && view.missingDays === 0 && view.today.length === 0 && view.week.length === 0,
  });
  const refresh = () => {
    meals.refresh();
    reads.forEach((read) => read.refresh());
  };
  // Retries only what did not load: the meal list, and the days with no copy.
  const retryMissing = () => {
    if (!meals.data) meals.refresh();
    reads.forEach((read) => {
      if (!read.data) read.refresh();
    });
  };
  const bars = (rows: SlotRow[]) =>
    rows.map((row) => ({
      label: row.name,
      value: row.grams,
      accessibleLabel: reachedAmount(row.grams, threshold.grams) ? `${row.name}, reached your amount` : row.name,
      colors: [reachedAmount(row.grams, threshold.grams) ? theme.colors.brand : theme.colors.muted],
    }));
  const chart = (label: string, rows: SlotRow[]) => (
    <BarChart
      label={label}
      unit="g"
      height={theme.sizes.weekVolumeChart}
      yAxis
      tickCount={4}
      target={threshold.grams === null ? undefined : { value: threshold.grams, label: `${threshold.grams} g` }}
      bars={bars(rows)}
    />
  );
  const saveDraft = () => {
    const grams = parseThreshold(draft);
    if (grams !== null) {
      threshold.set(grams);
      setDraft('');
    }
  };
  return (
    <PageLayout
      title="Protein by meal"
      subtitle="Trial · last 7 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Protein by meal"
            busy={busy}
            error={view ? (meals.error ?? reads.find((read) => read.error)?.error ?? null) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={meals.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load your meals"
              message="Check your connection and try again."
              action="Retry"
              loading={meals.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <Card>
                <AppText variant="heading">A protein amount per meal</AppText>
                <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
                  {threshold.grams === null
                    ? 'Set an amount in grams and see how many of your meals reach it. It stays on this phone, and the app suggests none.'
                    : `Your amount is ${threshold.grams} g.`}
                </AppText>
                <TextField
                  label={`Grams per meal (1 to ${PROTEIN_THRESHOLD_MAX})`}
                  value={draft}
                  onChangeText={setDraft}
                  keyboardType="number-pad"
                  placeholder="Grams"
                />
                {draft.trim() !== '' && parseThreshold(draft) === null ? (
                  <AppText tone="muted">Enter a number from 1 to {PROTEIN_THRESHOLD_MAX}.</AppText>
                ) : null}
                <AppButton title="Save amount" variant="surface" onPress={saveDraft} disabled={parseThreshold(draft) === null} />
                {threshold.grams !== null && (
                  <AppButton title="Clear amount" variant="ghost" onPress={() => threshold.set(null)} />
                )}
              </Card>
              {shown === 'empty' ? (
                <StateCard
                  title="No meals logged in the last 7 days"
                  message="Log your food and the protein in each meal shows here."
                />
              ) : (
                <>
                  <Card>
                    <AppText variant="heading">Today</AppText>
                    {!todayRead.data ? (
                      <>
                        <AppText tone="muted">{busy ? 'Reading today…' : 'Today could not be read.'}</AppText>
                        {!busy && <AppButton title="Retry" variant="surface" onPress={() => todayRead.refresh()} />}
                      </>
                    ) : view.today.length === 0 ? (
                      <AppText tone="muted">Nothing logged today yet.</AppText>
                    ) : (
                      <>
                        {chart('Protein per meal today', view.today)}
                        {view.today.map((row) => (
                          <Stack key={row.id} direction="row" justify="space-between">
                            <AppText variant="label">{row.name}</AppText>
                            <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                              {mealRowText(row, threshold.grams)}
                            </AppText>
                          </Stack>
                        ))}
                      </>
                    )}
                    {reachedText(view.todayReached, threshold.grams) && (
                      <AppText variant="label">{reachedText(view.todayReached, threshold.grams)}</AppText>
                    )}
                  </Card>
                  <Card>
                    <AppText variant="heading">This week</AppText>
                    <AppText variant="caption" tone="muted">
                      The average in each meal over the days you logged it.
                    </AppText>
                    {view.week.length > 0 && chart('Average protein per meal, last 7 days', view.week)}
                    {view.week.map((row) => (
                      <Stack key={row.id} direction="row" justify="space-between">
                        <AppText variant="label">{row.name}</AppText>
                        <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                          {mealRowText(row, threshold.grams)}
                        </AppText>
                      </Stack>
                    ))}
                    {reachedText(view.weekReached, threshold.grams) && (
                      <AppText variant="label">{reachedText(view.weekReached, threshold.grams)} this week</AppText>
                    )}
                    {view.missingDays > 0 && !busy && (
                      <>
                        <AppText variant="caption" tone="muted">
                          {view.missingDays === 1 ? '1 day' : `${view.missingDays} days`} could not be read, so the week covers fewer days.
                        </AppText>
                        <AppButton title="Retry" variant="surface" onPress={retryMissing} />
                      </>
                    )}
                  </Card>
                </>
              )}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
