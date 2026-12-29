import { useState } from 'react';
import { formatDateDisplay, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, BarChart, Card, ChipPicker, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FigureRow } from '../components/FigureRow';
import { InlineRetry } from '../components/InlineRetry';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { FOOD_SOURCES_BASIS, fibreGapLine, foodRows, foodSourcesSpec, hasAny, totalLine } from '../data/food-sources';
import { NUTRIENT_DAYS, NUTRIENT_DAYS_BASIS, emptyDays, emptyDaysLine, nutrientDaysSpec, nutrientRows, proteinDayRows, type DayRow, type NutrientKey } from '../data/nutrient-days';
import { refreshAll } from '../data/refresh-all';
import { countedReadSpec, countedWithin } from '../data/shared-reads';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

type Chip = 'protein' | NutrientKey;
const CHIPS: { label: string; value: Chip }[] = [
  { label: 'Protein', value: 'protein' },
  { label: 'Fibre', value: 'fibre' },
  { label: 'Sugar', value: 'sugar' },
  { label: 'Sodium', value: 'sodium' },
  { label: 'Saturated fat', value: 'satFat' },
];
const UNITS: Record<Chip, string> = { protein: 'g', fibre: 'g', sugar: 'g', sodium: 'mg', satFat: 'g' };

/**
 * Trial: for one nutrient at a time, the foods that gave the most (protein and fibre, which the app sums by food) and
 * each day's total. A day with nothing recorded says so, and nothing is ranked or judged beyond what is stored.
 */
export function NutrientSourcesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('nutrient-sources', today);
  const [chip, setChip] = useState<Chip>('protein');
  const ranked = chip === 'protein' || chip === 'fibre' ? chip : null;
  const sources = useTrialResource(foodSourcesSpec, ranked ? gate : 'loading');
  const counted = useTrialResource(countedReadSpec(today), chip === 'protein' ? gate : 'loading');
  const days = useTrialResource(nutrientDaysSpec, chip === 'protein' ? 'loading' : gate);
  const reads = chip === 'protein' ? [sources, counted] : chip === 'fibre' ? [sources, days] : [days];
  const busy = reads.some((read) => read.loading);
  const refreshing = reads.some((read) => read.refreshing);
  const refresh = refreshAll(...reads);
  const label = CHIPS.find((c) => c.value === chip)!.label;
  // Every read behind this chip failed: one card says so, in place of a failed line in each.
  const nothingRead = gate === 'failed' || reads.every((read) => !read.data && !!read.error);

  const unread = (read: { error?: string | null; refresh: () => unknown }, what: string) =>
    read.error ? (
      <InlineRetry failure={read.error} message={`Couldn’t load ${what}.`} onRetry={read.refresh} what={what} />
    ) : (
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    );

  function topFoods(nutrient: 'protein' | 'fibre') {
    const answer = sources.data;
    const block = answer ? answer[nutrient] : null;
    const gap = answer && nutrient === 'fibre' ? fibreGapLine(answer) : null;
    return (
      <Card>
        <AppText variant="heading">Top foods for {nutrient}</AppText>
        {!answer || !block ? (
          unread(sources, 'your foods')
        ) : !hasAny(answer) ? (
          <AppText tone="muted">No complete day with protein or fibre yet. Mark a day’s food as complete and the foods that gave the most show here.</AppText>
        ) : (
          <>
            <AppText variant="caption" tone="muted" accessible accessibilityLabel={totalLine(nutrient, block.totalG, answer.days)}>
              {totalLine(nutrient, block.totalG, answer.days)}
            </AppText>
            {block.top.length === 0 ? <AppText tone="muted">{`No logged food had any ${nutrient} stored.`}</AppText> : null}
            <Stack gap="md">
              {foodRows(nutrient, block.top).map((row) => (
                <FigureRow key={`${nutrient}:${row.key}`} title={row.name} value={row.text} label={row.spoken} />
              ))}
            </Stack>
          </>
        )}
        {gap ? <AppText variant="caption" tone="muted">{gap}</AppText> : null}
      </Card>
    );
  }

  function eachDay() {
    const read = chip === 'protein' ? counted : days;
    const rows: DayRow[] | null =
      chip === 'protein'
        ? counted.data
          ? proteinDayRows(countedWithin(counted.data, today, NUTRIENT_DAYS))
          : null
        : days.data
          ? nutrientRows(days.data, chip)
          : null;
    // A day with nothing recorded has no bar, so a gap is never drawn as zero.
    const latest = (rows ?? []).filter((row) => row.amount !== null).slice(0, 7).reverse();
    // A weekday alone names a bar only while the days run on: with a gap, "Mon … Mon" says nothing, so the date is shown.
    const inARow = latest.every((row, i) => i === 0 || row.date === shiftDateStr(latest[i - 1].date, 1));
    const bars = latest.map((row) => ({
      label: inARow ? row.title.split(' ')[0] : formatDateDisplay(row.date, 'short'),
      value: row.amount as number,
      accessibleLabel: row.title,
      colors: [theme.colors.brand],
    }));
    const gap = chip !== 'protein' && days.data ? emptyDaysLine(emptyDays(days.data)) : null;
    return (
      <Card>
        <AppText variant="heading">Each day</AppText>
        {!rows ? (
          unread(read, 'your days')
        ) : rows.length === 0 ? (
          <AppText tone="muted">
            {chip === 'protein' ? `No day marked complete in the last ${NUTRIENT_DAYS} days.` : `No food logged in the last ${NUTRIENT_DAYS} days.`}
          </AppText>
        ) : (
          <>
            {bars.length > 0 ? <BarChart label={`${label} by day, latest recorded`} unit={UNITS[chip]} height={theme.sizes.weekVolumeChart} bars={bars} /> : null}
            <Stack gap="md">
              {rows.map((row) => (
                <FigureRow key={row.key} title={row.title} value={row.value} lines={row.note ? [row.note] : []} label={row.spoken} />
              ))}
            </Stack>
          </>
        )}
        {gap ? <AppText variant="caption" tone="muted">{gap}</AppText> : null}
      </Card>
    );
  }

  return (
    <PageLayout
      title="Where nutrients come from"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Where nutrients come from" busy={busy} error={reads.find((read) => read.data && read.error)?.error ?? null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : (
            <>
              <ChipPicker label="Nutrient" value={chip} options={CHIPS} onChange={(value) => value && setChip(value)} />
              <Stack key={chip} gap="lg">
                {nothingRead ? (
                  <ReadFailedCard failure={reads.map((read) => read.error)} title="Couldn’t load your foods" loading={refreshing} onRetry={refresh} />
                ) : (
                  <>
                    {ranked ? topFoods(ranked) : null}
                    {eachDay()}
                  </>
                )}
              </Stack>
              <AppText variant="caption" tone="muted">
                {chip === 'protein' ? `Each day’s protein is the total for that day; only days marked complete are shown. ${FOOD_SOURCES_BASIS}` : ranked ? `${FOOD_SOURCES_BASIS} Each day: ${NUTRIENT_DAYS_BASIS}` : NUTRIENT_DAYS_BASIS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
