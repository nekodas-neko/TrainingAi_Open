import { useState } from 'react';
import { SpokenRow } from '../components/SpokenRow';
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
import { trialView } from '../data/trial-state';
import { useProteinThreshold } from '../data/useProteinThreshold';
import { useTrialGate } from '../data/useTrials';
import { useProteinReads } from '../data/protein-reads';
import { TrialOff } from '../components/TrialOff';
import { InlineRetry } from '../components/InlineRetry';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StartAgain } from '../components/StartAgain';

/**
 * Trial: protein per meal, today and over the last seven days, from the food logs the phone already holds,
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
  // The meal types and the seven days come from the nutrition store the phone already holds: no request.
  const { mealTypes, days, refresh, loading } = useProteinReads(dates, gate);
  const view = mealTypes ? proteinView(mealTypes, days, today, threshold.grams) : null;
  const todayLogs = days[days.length - 1].logs;
  const shown = trialView({
    gate,
    // The meal list and at least one day are enough to show; a day that failed is named on its card.
    hasData: !!view && days.some((day) => !!day.logs),
    loading,
    empty: !!view && view.missingDays === 0 && view.today.length === 0 && view.week.length === 0,
  });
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
            busy={loading}
            error={proteinStatusError(view, !!todayLogs)}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={loading} onRefresh={gate === 'on' ? refresh : undefined}>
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
              action={PROTEIN_RETRY.meals}
              loading={loading}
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
              {shown === 'empty' ? (
                <StateCard
                  title="No meals logged in the last 7 days"
                  message="Log your food and the protein in each meal shows here."
                />
              ) : (
                <>
                  <Card>
                    <AppText variant="heading">Today</AppText>
                    {!todayLogs ? (
                      <>
                        <AppText tone="muted">Today could not be read.</AppText>
                        <AppButton title={PROTEIN_RETRY.today} variant="surface" onPress={refresh} />
                      </>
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
                  <Card>
                    <AppText variant="heading">This week</AppText>
                    <AppText variant="caption" tone="muted">
                      The average in each meal over the days you logged it.
                    </AppText>
                    {view.week.length > 0 && chart('Average protein per meal, last 7 days', view.week)}
                    {view.week.map((row) => (
                      <SpokenRow key={row.id} label={row.name} text={mealRowText(row, threshold.grams)} labelProps={{ variant: 'label' }} textProps={{ variant: 'caption', tone: 'muted', style: { fontVariant: ['tabular-nums'] } }} />
                    ))}
                    {reachedText(view.weekReached, threshold.grams) && (
                      <AppText variant="label">{reachedText(view.weekReached, threshold.grams)} this week</AppText>
                    )}
                    {view.missingDays > 0 && (
                      <>
                        <AppText variant="caption" tone="muted">
                          {view.missingDays === 1 ? '1 day' : `${view.missingDays} days`} could not be read, so the week covers fewer days.
                        </AppText>
                        <AppButton title={PROTEIN_RETRY.days} variant="surface" onPress={refresh} />
                      </>
                    )}
                  </Card>
                </>
              )}
            </>
          )}
          {shown !== 'off' && threshold.saveFailed ? <SaveFailedNote /> : null}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
