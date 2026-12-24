import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { useState, memo } from 'react';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  AppText,
  Disclosure,
  ListRow,
  SegmentedControl,
  Skeleton,
  Stack,
  StackedBarChart,
  StatusIndicator,
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { energySpec } from '../../health/data/models';
import { adherenceSpec, weeklySpec } from '../data/models';
import { useFoodLogPending, useNutritionBase, useNutritionView } from '../data/NutritionProvider';
import { useRecordedIntake } from '../data/useRecordedIntake';
import { WEEKLY_CHART_HEIGHT, adherenceBlockHeight } from '../data/reserved-heights';
import { resourceWaiting } from '../../workouts/data/resource-wait';
import { loggedAverage, weekWithToday } from '../data/weekly-today';
const percent = (value: number | null | undefined) =>
  value == null ? '—' : Math.round(value * 100) + '%';
function WeeklyNutritionImpl({
  onDay,
  calorieTarget,
}: {
  onDay: (date: string) => void;
  /** The day's calorie budget as the energy card shows it, so the chart's line agrees with it. */
  calorieTarget?: number | null;
}) {
  const { theme } = useTheme();
  const state = useWorkoutResource(weeklySpec);
  // Today's bar reads the phone's own figure, the one the energy card shows; see weekly-today.ts.
  const { today } = useNutritionBase();
  const view = useNutritionView();
  const pending = useFoodLogPending(today);
  const energy = useWorkoutResource(energySpec(today));
  const intake = useRecordedIntake(
    today,
    energy.data?.date === today ? energy.data.balance : null,
  ).intake;
  const days = state.data
    ? weekWithToday(state.data, {
        date: today,
        intake,
        totals: view.totals,
        recorded: view.logs.length > 0 || pending,
      })
    : undefined;
  const adherence = useWorkoutResource(adherenceSpec);
  const [metric, setMetric] = useState<'calories' | 'proteinG' | 'carbsG' | 'fatG'>('calories');
  const { days: loggedDays, average } = loggedAverage(days ?? [], metric);
  const target =
    metric === 'calories' && calorieTarget != null && calorieTarget > 0
      ? { value: calorieTarget, label: `Target: ${formatKcal(calorieTarget)}/day` }
      : undefined;
  const color = {
    calories: theme.colors.brand,
    proteinG: theme.macros.protein,
    carbsG: theme.macros.carbs,
    fatG: theme.macros.fat,
  }[metric];
  return (
    <>
      <Stack direction="row" justify="space-between" align="center">
        <AppText variant="eyebrow" tone="muted">
          7-day nutrition
        </AppText>
        <StatusIndicator
          label="Weekly nutrition"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      </Stack>
      <SegmentedControl
        label="Nutrition chart metric"
        value={metric}
        options={[
          { value: 'calories', label: 'Calories' },
          { value: 'proteinG', label: 'Protein' },
          { value: 'carbsG', label: 'Carbs' },
          { value: 'fatG', label: 'Fat' },
        ]}
        onChange={setMetric}
      />
      {days ? (
        <StackedBarChart
          label="Seven days of nutrition"
          unit={metric === 'calories' ? 'kcal' : 'g'}
          readable
          gridlines
          yAxis
          target={target}
          bars={days.map((d) => ({
            label: formatDateDisplay(d.date, 'weekday'),
            segments:
              d.logged === false
                ? []
                : [
                    {
                      label: metric,
                      value: d[metric],
                      color: d.isToday ? color : color + '99',
                    },
                  ],
          }))}
        />
      ) : (
        <Skeleton style={{ height: WEEKLY_CHART_HEIGHT }} />
      )}
      <AppText variant="caption" tone="muted">
        {average == null
          ? 'No food logged this week yet.'
          : `${target ? `Target: ${formatKcal(calorieTarget!)}/day · ` : ''}avg of ${plural(loggedDays, 'logged day', 'logged days')}: ${formatCount(average)} ${metric === 'calories' ? 'kcal' : 'g'}`}
      </AppText>
      {adherence.data && adherence.data.requiredMealTypeCount > 0 && (
        <Stack gap="xs">
          <Stack direction="row" justify="space-between" align="center">
            <AppText variant="caption" tone="muted">
              Adherence · last 7 days
            </AppText>
            <AppText variant="label" style={{ fontVariant: ['tabular-nums'] }}>
              {percent(adherence.data.adherence7d)}
            </AppText>
          </Stack>
          <Stack direction="row" justify="space-between" align="center">
            <AppText variant="caption" tone="muted">
              Adherence · last 28 days
            </AppText>
            <AppText variant="label" style={{ fontVariant: ['tabular-nums'] }}>
              {percent(adherence.data.adherence28d)}
            </AppText>
          </Stack>
          <AppText variant="finePrint" tone="muted">
            % of days every required meal ({adherence.data.requiredMealTypeCount}) was logged
          </AppText>
        </Stack>
      )}
      {!adherence.data && resourceWaiting(adherence) && (
        <Skeleton style={{ height: adherenceBlockHeight(theme) }} />
      )}
      {adherence.error && (
        <StatusIndicator
          label="Meal adherence"
          busy={adherence.loading}
          error={adherence.error}
          onRetry={adherence.refresh}
        />
      )}
      <Disclosure title="View daily totals">
        {days?.map((d) => (
          <ListRow
            key={d.date}
            title={formatDateDisplay(d.date, 'short')}
            subtitle={
              d.logged === false
                ? 'Not logged'
                : `${formatKcal(d.calories)} · P ${Math.round(d.proteinG)} · C ${Math.round(d.carbsG)} · F ${Math.round(d.fatG)}`
            }
            onPress={() => onDay(d.date)}
          />
        ))}
      </Disclosure>
    </>
  );
}

export const WeeklyNutrition = memo(WeeklyNutritionImpl);
