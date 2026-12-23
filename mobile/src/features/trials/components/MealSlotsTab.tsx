import { useState } from 'react';
import { SpokenRow } from './SpokenRow';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  BarChart,
  Card,
  PageLayout,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  PROTEIN_RETRY,
  PROTEIN_THRESHOLD_MAX,
  mealRowText,
  parseThreshold,
  proteinStatusError,
  proteinView,
  reachedAmount,
  reachedText,
  weekDates,
  type SlotRow,
} from '../data/protein-meals';
import { useProteinThreshold } from '../data/useProteinThreshold';
import { useProteinReads } from '../data/protein-reads';
import { MEAL_SLOTS_BASIS, mealList, slotRows } from '../data/meal-slots';
import { nutrientDaysSpec } from '../data/nutrient-days';
import { useTrialResource } from '../data/useTrialResource';
import { FigureRow } from './FigureRow';
import type { MealsTabProps } from './meals-tab';
import { InlineRetry } from './InlineRetry';
import { SaveFailedNote } from './SaveFailedNote';
import { StartAgain } from './StartAgain';

/**
 * Meals and timing, the Meals tab: each meal slot with its usual calories and protein, how many meals reached the
 * amount you set, and today's and the week's protein. There is no default amount, and nothing here advises on one.
 */
export function MealSlotsTab({ onBack, tabs }: MealsTabProps) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = 'on' as const;
  const calories = useTrialResource(nutrientDaysSpec, gate);
  const threshold = useProteinThreshold();
  const [draft, setDraft] = useState('');
  const dates = weekDates(today);
  // The meal types and the seven days come from the nutrition store the phone already holds: no request.
  const { mealTypes, days, readingDays, readingMeals, refresh, loading } = useProteinReads(dates, gate);
  const view = mealTypes ? proteinView(mealTypes, days, today, threshold.grams) : null;
  const todayLogs = days[days.length - 1].logs;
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
  const list = mealList(mealTypes ?? [], view?.week ?? [], calories.data ? slotRows(calories.data.slots) : [], threshold.grams);
  const proteinUnread = !view || !days.some((day) => !!day.logs);
  // A line about none or about a failed read waits for its read to finish (#4612).
  const reading = readingMeals || readingDays.length > 0;
  const unreadDays = view ? view.missingDays - readingDays.length : 0;
  const todayReading = readingDays.includes(today);
  const emptyWeek = !!view && !proteinUnread && !reading && view.missingDays === 0 && view.week.length === 0;
  const refreshBoth = () => {
    refresh();
    calories.refresh();
  };
  const saveDraft = () => {
    const grams = parseThreshold(draft);
    if (grams !== null) {
      threshold.set(grams);
      setDraft('');
    }
  };
  return (
    <PageLayout
      title="Meals and timing"
      subtitle="Trial · calories 30 days, protein 7"
      onBack={onBack}
      actions={
        <StatusIndicator
          label="Meals and timing"
          busy={loading || calories.loading}
          error={proteinStatusError(view && { missingDays: unreadDays }, !!todayLogs || todayReading) ?? (calories.data ? calories.error : null)}
          onRetry={refreshBoth}
        />
      }
    >
      <TabPanel refreshing={loading || calories.refreshing} onRefresh={refreshBoth}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {tabs}
          <Card>
            <AppText variant="heading">Your meals</AppText>
            <AppText variant="caption" tone="muted">Average calories and protein in each, over the days you logged it.</AppText>
            <Stack gap="md">
              {list.map((row) => (
                <FigureRow key={row.key} title={row.name} value={row.kcal} lines={row.lines} label={row.label} />
              ))}
            </Stack>
            {!proteinUnread && view && view.week.length > 0 && reachedText(view.weekReached, threshold.grams) ? (
              <AppText variant="label">{reachedText(view.weekReached, threshold.grams)} this week</AppText>
            ) : null}
            {!proteinUnread && unreadDays > 0 ? (
              <InlineRetry
                message={`${unreadDays === 1 ? '1 day' : `${unreadDays} days`} could not be read, so the week covers fewer days.`}
                label={PROTEIN_RETRY.days}
                onRetry={refresh}
              />
            ) : reading ? (
              <AppText tone="muted">Protein is still loading.</AppText>
            ) : proteinUnread ? (
              <InlineRetry message="Couldn’t load your meals, so protein is missing." label={PROTEIN_RETRY.meals} onRetry={refresh} />
            ) : null}
            {calories.data ? null : calories.error ? (
              <InlineRetry message="Couldn’t load your calories." onRetry={calories.refresh} what="calories" />
            ) : (
              <AppText tone="muted">Calories are still loading.</AppText>
            )}
            {list.length === 0 && !proteinUnread && !reading && calories.data ? (
              <AppText tone="muted">No food logged yet. Log food in your meal slots and each one shows here.</AppText>
            ) : null}
          </Card>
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
            {threshold.failed ? (
              <>
                <InlineRetry message="Your saved amount could not be read, so it cannot be changed yet." onRetry={threshold.retry} what="your saved protein amount" />
                {threshold.startAgain ? <StartAgain onConfirm={threshold.startAgain} what="your saved protein amount" /> : null}
              </>
            ) : null}
            <AppButton
              title="Save amount"
              accessibilityLabel="Save protein amount per meal"
              variant="surface"
              onPress={saveDraft}
              disabled={parseThreshold(draft) === null || !threshold.loaded}
            />
            {threshold.loaded && threshold.grams !== null && (
              <AppButton title="Clear amount" accessibilityLabel="Clear protein amount per meal" variant="ghost" onPress={() => threshold.set(null)} />
            )}
          </Card>
          {emptyWeek ? (
            <StateCard title="No meals logged in the last 7 days" message="Log your food and the protein in each meal shows here." />
          ) : view && !proteinUnread ? (
            <>
              <Card>
                <AppText variant="heading">Today</AppText>
                {!todayLogs && todayReading ? (
                  <AppText tone="muted">Today is still loading.</AppText>
                ) : !todayLogs ? (
                  <InlineRetry message="Today could not be read." label={PROTEIN_RETRY.today} onRetry={refresh} />
                ) : view.today.length === 0 ? (
                  <AppText tone="muted">Nothing logged today yet.</AppText>
                ) : (
                  <>
                    {chart('Protein per meal today', view.today)}
                    {view.today.map((row) => (
                      <SpokenRow key={row.id} label={row.name} text={mealRowText(row, threshold.grams)} labelProps={{ variant: 'label' }} textProps={{ variant: 'caption', tone: 'muted', style: { fontVariant: ['tabular-nums'] } }} />
                    ))}
                  </>
                )}
                {reachedText(view.todayReached, threshold.grams) && (
                  <AppText variant="label">{reachedText(view.todayReached, threshold.grams)}</AppText>
                )}
              </Card>
              {view.week.length > 0 ? (
                <Card>
                  <AppText variant="heading">This week</AppText>
                  <AppText variant="caption" tone="muted">
                    The average protein in each meal over the days you logged it.
                  </AppText>
                  {chart('Average protein per meal, last 7 days', view.week)}
                </Card>
              ) : null}
            </>
          ) : null}
          <AppText variant="caption" tone="muted">{MEAL_SLOTS_BASIS}</AppText>
          {threshold.saveFailed ? <SaveFailedNote /> : null}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
