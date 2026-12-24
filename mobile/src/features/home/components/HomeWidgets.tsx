import { memo } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatCount, formatFixed, formatKcal, formatRatio, waterParts } from '@trainingai/shared/format/number';
import { balanceProvenance, budgetLine } from '../../nutrition/data/budget-line';
import { useRecordedIntake } from '../../nutrition/data/useRecordedIntake';
import { sleepStageLegend, SLEEP_LEGEND_MIN_FONT_SCALE } from '../data/sleep-legend';
import { HrDayCard } from '../../health/components/HrDayCard';
import { verdictSpec } from '../../health/data/checkin';
import { verdictCopy } from '@trainingai/shared/health/sleep-verdict-copy';
import { acwrBandByKey } from '@trainingai/shared/ai-periodization/acwr';
import { recoveryBand } from '@trainingai/shared/health/recovery-band';
import { nativeColor } from '../../../shared/ui';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { ResourceSpec, ResourceState } from '../../workouts/data/WorkoutResources';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import { TouchSurface } from '../../../shared/ui/TouchSurface';
import {
  AppText,
  Card,
  RereadingSpinner,
  Grid,
  MetricCard,
  Icon,
  LineChart,
  ProgressBar,
  SegmentRing,
  Stack,
  AppButton,
} from '../../../shared/ui';
import type { HealthDetail } from '../../health/screens/HealthDetailScreen';
import { OuraStaleNote } from '../../devices/components/OuraStaleNote';
import {
  useHealthBody,
  useHealthClock,
  useHealthSelector,
  useHealthSleep,
} from '../../health/data/HealthDataProvider';
import { sleepWokeEnd } from '../../health/data/body-view';
import { useOuraHandoff, type OuraHandoffStatus } from '../../health/OuraHandoffProvider';
import { hasLastNight } from '../../health/data/oura-handoff';
import { hidesSleepVerdict } from '../../health/data/partial-night-view';
import {
  energySpec,
  goalsSpec,
  hrSpec,
  loadSpec,
  metricValue,
  recoverySpec,
} from '../../health/data/models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useNutritionView } from '../../nutrition/data/NutritionProvider';
import { useHome } from '../data/HomeProvider';
import { ReadinessPromptCard } from './ReadinessPromptCard';
import { SleepRatingRow } from './SleepRatingRow';
import { CollectionCard } from '../../collection/components/CollectionCard';
import { metricLabels } from '../data/models';
import { budgetEnergyModel } from '../../nutrition/data/energy-model';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bandColor, sleepGoalBar } from '../../../shared/theme/tokens';
import { shiftDateStr, formatTimeOfDay } from '@trainingai/shared/date-utils';
import { DEFAULT_SLEEP_GOAL_HOURS } from '@trainingai/shared/health/daily-goals';
import { formatHoursMinutes, formatKg } from '@trainingai/shared/format/units'
import { answeredSleepFeelDisplay } from '../../health/data/morning-scale';

/**
 * A macro for Home's tiles and nutrition card. Nothing logged is "—", not "0 g": the totals of an
 * empty day are zeros, but no macro was recorded, so only the device's own reading may stand in.
 */
function recordedMacro(
  hasLogs: boolean,
  logged: number | null | undefined,
  fallback: number | null | undefined,
) {
  return (hasLogs ? logged : null) ?? fallback ?? null;
}

function HomeMetricTilesImpl({
  openBody,
  openNutrition,
  log,
}: {
  openBody: () => void;
  openNutrition: () => void;
  log: (field: 'weightKg' | 'steps' | 'waterMl') => void;
}) {
  const { today: healthToday } = useHealthClock();
  const healthBody = useHealthBody();
  const home = useHome();
  const nutritionView = useNutritionView();
  const { theme } = useTheme();
  const today = healthBody?.today?.date === healthToday ? healthBody.today : null;
  const energy = useWorkoutResource(energySpec(healthToday));
  const resolved = useRecordedIntake(healthToday, energy.data?.balance);
  const nutrition = nutritionView.totals;
  const logged = nutritionView.logs.length > 0;
  const values: Record<
    string,
    {
      value: number | null;
      unit: string;
      icon: 'scale' | 'legs' | 'flame' | 'water' | 'nutrition';
      field?: 'weightKg' | 'steps' | 'waterMl';
      nutrition?: boolean;
    }
  > = {
    weightKg: {
      value: healthBody?.latestWeightKg ?? null,
      unit: 'kg',
      icon: 'scale',
      field: 'weightKg',
    },
    steps: { value: today?.steps ?? null, unit: '', icon: 'legs', field: 'steps' },
    calories: {
      value: resolved.intake ?? today?.calories ?? null,
      unit: 'kcal',
      icon: 'flame',
      nutrition: true,
    },
    distanceKm: { value: today?.distanceKm ?? null, unit: 'km', icon: 'legs' },
    protein: {
      value: recordedMacro(logged, nutrition?.proteinG, today?.protein),
      unit: 'g',
      icon: 'nutrition',
      nutrition: true,
    },
    carb: {
      value: recordedMacro(logged, nutrition?.carbsG, today?.carb),
      unit: 'g',
      icon: 'nutrition',
      nutrition: true,
    },
    fat: {
      value: recordedMacro(logged, nutrition?.fatG, today?.fat),
      unit: 'g',
      icon: 'nutrition',
      nutrition: true,
    },
    waterIntake: { value: today?.waterMl ?? null, unit: 'ml', icon: 'water', field: 'waterMl' },
  };
  return (
    <Grid columns={3}>
      {(home.preferences.homeWidgets ?? ['weightKg', 'steps', 'calories']).flatMap((key) => {
        const value = values[key];
        const tileColor =
          nativeColor(home.preferences.pillColors?.[key]) ??
          (key === 'steps'
            ? theme.homeCards.streakRight
            : key === 'calories'
              ? theme.scores.activity
              : theme.colors.brand);
        if (!value) {
          return [];
        }
        const water = key === 'waterIntake' ? waterParts(value.value) : null;
        return [
          <MetricCard
            key={key}
            dense
            centered
            label={metricLabels[key as keyof typeof metricLabels]}
            value={
              water?.value ??
              key === 'weightKg' ? formatFixed(value.value, 1) : metricValue(value.value, '', key === 'distanceKm' ? 1 : 0)
            }
            unit={water?.unit ?? value.unit}
            icon={value.icon}
            accent={tileColor}
            openLabel={value.nutrition ? 'View Nutrition' : 'View body measurements'}
            onOpen={value.nutrition ? openNutrition : openBody}
            onLog={value.field ? () => log(value.field!) : undefined}
          />,
        ];
      })}
    </Grid>
  );
}
type WidgetProps = {
  id: string;
  openBody: () => void;
  openNutrition: () => void;
  openDetail: (detail: HealthDetail) => void;
  openReadiness: () => void;
  openTraining?: () => void;
  openMorning?: () => void;
  openCollection?: () => void;
};
function CollectionWidget({ id, openCollection }: WidgetProps) {
  const { theme } = useTheme();
  const home = useHome();
  return (
    <CollectionCard
      accent={nativeColor(home.preferences.cardColors?.[id]) ?? theme.homeCards.collectionWidget}
      openCollection={openCollection ?? (() => {})}
    />
  );
}
type Extra = {
  goals?: ResourceState<z.infer<typeof goalsSpec.schema>>;
  load?: ResourceState<z.infer<typeof loadSpec.schema>>;
  recovery?: ResourceState<z.infer<typeof recoverySpec.schema>>;
  hr?: ResourceState<z.infer<ReturnType<typeof hrSpec>['schema']>>;
  energy?: ResourceState<z.infer<ReturnType<typeof energySpec>['schema']>>;
};
function ResourceWidget<T>({
  spec,
  render,
}: {
  spec: ResourceSpec<T>;
  render: (state: ResourceState<T>) => ReactNode;
}) {
  const state = useWorkoutResource(spec);
  return render(state);
}
function HomeWidgetImpl(props: WidgetProps) {
  const { today } = useHealthClock();
  if (props.id === 'collectionWidget') return <CollectionWidget {...props} />;
  if (props.id === 'sleepWidget' || props.id === 'stepsWidget')
    return (
      <ResourceWidget
        spec={goalsSpec}
        render={(goals) => <HomeWidgetBody {...props} goals={goals} />}
      />
    );
  if (props.id === 'acwrWidget')
    return (
      <ResourceWidget
        spec={loadSpec}
        render={(load) => <HomeWidgetBody {...props} load={load} />}
      />
    );
  if (props.id === 'muscleStatusWidget')
    return (
      <ResourceWidget
        spec={recoverySpec}
        render={(recovery) => <HomeWidgetBody {...props} recovery={recovery} />}
      />
    );
  if (props.id === 'hrChartWidget')
    return (
      <ResourceWidget spec={hrSpec(today)} render={(hr) => <HomeWidgetBody {...props} hr={hr} />} />
    );
  if (props.id === 'nutritionDonut' || props.id === 'energyBalanceWidget')
    return (
      <ResourceWidget
        spec={energySpec(today)}
        render={(energy) => <HomeWidgetBody {...props} energy={energy} />}
      />
    );
  return <HomeWidgetBody {...props} />;
}
export const HomeWidget = memo(HomeWidgetImpl);
const handoffMessages: Record<Exclude<OuraHandoffStatus, 'idle'>, string> = {
  syncing: 'Syncing last night’s sleep from Oura…',
  timeout: 'Last night’s sleep hasn’t arrived from Oura yet.',
  not_opened: 'Oura didn’t open. Try again in a moment.',
  not_connected: 'Oura isn’t connected, so there’s nothing to sync.',
  not_installed: 'The Oura app isn’t installed on this phone.',
};

function HomeWidgetBody({
  id,
  openBody,
  openNutrition,
  openReadiness,
  openTraining = openBody,
  openMorning,
  goals,
  load,
  recovery,
  energy,
}: WidgetProps & Extra) {
  const { theme } = useTheme();
  const { today: healthToday, timezone: healthZone } = useHealthClock();
  const healthBody = useHealthBody();
  const healthSleep = useHealthSleep();
  const healthCheckins = useHealthSelector((state) => state.checkins);
  const handoff = useOuraHandoff();
  const home = useHome();
  const nutritionView = useNutritionView();
  const today = healthBody?.today?.date === healthToday ? healthBody.today : null;
  const accent =
    nativeColor(home.preferences.cardColors?.[id]) ??
    theme.homeCards[id as keyof typeof theme.homeCards];
  const title = (label: string) => (
    <AppText variant="eyebrow" tone="muted">
      {label}
    </AppText>
  );
  const resolvedIntake = useRecordedIntake(healthToday, energy?.data?.balance);
  if (id === 'nutritionDonut') {
    // The Nutrition card's arithmetic; this card has always taken the budget alone as its goal.
    const { total, goal, remaining } = budgetEnergyModel({
      totals: nutritionView.totals,
      recordedIntake: resolvedIntake.intake,
      budgetKcal: energy?.data?.balance?.budgetKcal,
    });
    const provenance = balanceProvenance(energy?.data?.balance);
    // The ring, bar and caption read the same eaten figure as "left": before the food store loads,
    // the model counts the recorded intake, and `total` is still null.
    const eaten = goal !== null && remaining !== null ? goal - remaining : null;
    return (
      <TouchSurface
        onPress={openNutrition}
        accessibilityRole="button"
        accessibilityLabel="View Nutrition"
      >
        <Card accent={accent}>
          <Stack direction="row" align="center" gap="lg">
            <SegmentRing
              label="Calories toward today’s budget"
              size={theme.sizes.homeNutritionRing}
              thickness={theme.sizes.homeNutritionRingStroke}
              value={eaten !== null && goal ? eaten / goal : 0}
              segments={[{ share: 1, color: theme.colors.brand }]}
            >
              {/* At 11 sp four digits and a comma are wider than the hole, so this number alone shrinks to fit. */}
              <AppText
                variant="ringValue"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.6}
                style={{
                  width: theme.sizes.homeNutritionRing - 2 * theme.sizes.homeNutritionRingStroke - 3 * theme.spacing.xxs,
                  textAlign: 'center',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {remaining === null ? '…' : formatCount(Math.abs(Math.round(remaining)))}
              </AppText>
              <AppText
                variant="ringWord"
                style={{ color: theme.fade.wordColor, opacity: theme.fade.wordOpacity }}
              >
                {remaining !== null && remaining < 0 ? 'over' : 'left'}
              </AppText>
            </SegmentRing>
            <Stack style={{ flex: 1, minWidth: 0 }} gap="xs">
              <Stack direction="row" align="baseline" justify="space-between" gap="xs">
                <AppText variant="cardTitle" tone="muted">
                  Nutrition
                </AppText>
                <RereadingSpinner episode={energy?.rereading} />
                <AppText variant="caption" tone="muted" style={{ flexShrink: 1 }}>
                  {goal === null
                    ? ''
                    : `${formatCount(eaten ?? 0)} / ${formatKcal(goal)}`}
                </AppText>
              </Stack>
              <ProgressBar value={eaten !== null && goal ? eaten / goal : 0} />
              {provenance && (
                <AppText variant="micro" tone="muted" style={{ fontWeight: '400' }}>
                  {budgetLine(provenance, energy?.data?.balance, energy?.data?.activeBreakdown)}
                </AppText>
              )}
              <Stack gap="xxs">
                {(['proteinG', 'carbsG', 'fatG'] as const).map((key, index) => {
                  const color = [theme.macros.protein, theme.macros.carbs, theme.macros.fat][index];
                  return (
                    <Stack key={key} direction="row" align="center" gap="sm">
                      <View
                        style={{
                          width: theme.sizes.legendDot,
                          height: theme.sizes.legendDot,
                          borderRadius: theme.radii.pill,
                          backgroundColor: color,
                        }}
                      />
                      <AppText variant="micro" tone="muted" style={{ flex: 1, fontWeight: '400' }}>
                        {['Protein', 'Carbs', 'Fat'][index]}
                      </AppText>
                      <AppText variant="micro" style={{ color, fontWeight: '700' }}>
                        {metricValue(
                          recordedMacro(
                            nutritionView.logs.length > 0,
                            total?.[key],
                            today?.[
                              ({ proteinG: 'protein', carbsG: 'carb', fatG: 'fat' } as const)[key]
                            ],
                          ),
                          'g',
                          1,
                        )}
                      </AppText>
                    </Stack>
                  );
                })}
              </Stack>
            </Stack>
          </Stack>
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'energyBalanceWidget') {
    const balance = energy?.data?.balance;
    const intake = resolvedIntake.intake;
    const { remaining } = budgetEnergyModel({
      totals: nutritionView.totals,
      recordedIntake: intake,
      budgetKcal: balance?.budgetKcal,
    });
    return (
      <TouchSurface
        onPress={openNutrition}
        accessibilityRole="button"
        accessibilityLabel="View energy balance"
      >
        <Card accent={accent}>
          <Stack direction="row" justify="space-between">
            {title('Energy balance')}
            <AppText variant="micro" tone="muted">
              {resolvedIntake.zoneLabel}
            </AppText>
          </Stack>
          <AppText variant="hero">
            {remaining === null ? '—' : formatCount(Math.abs(Math.round(remaining)))}{' '}
            <AppText variant="caption" tone="muted">
              kcal {remaining != null && remaining < 0 ? 'over target' : 'left today'}
            </AppText>
          </AppText>
          <ProgressBar
            value={intake != null && balance?.budgetKcal ? intake / balance.budgetKcal : 0}
          />
          <AppText variant="micro" tone="muted">
            {metricValue(intake)} eaten · {metricValue(balance?.expenditureKcal)} burned
            {energy?.data?.maintenance?.source === 'calibrated'
              ? ` · ${formatCount(energy.data.maintenance.kcal)} maintenance`
              : ''}
          </AppText>
          {!balance && energy?.data && (
            <AppText variant="caption" tone="muted">
              Add your {energy.data.missingProfileFields.join(', ')} in Profile.
            </AppText>
          )}
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'weightSparkline') {
    const days = home.preferences.weightLookback === 30 ? 30 : 7;
    const from = shiftDateStr(healthToday, -(days - 1));
    const points = (
      healthBody?.weightTrend ??
      healthBody?.recent.flatMap((row) =>
        row.weightKg == null ? [] : [{ date: row.date, weightKg: row.weightKg }],
      ) ??
      []
    )
      .filter((row) => row.date >= from)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((row) => ({ label: row.date, value: row.weightKg }));
    return (
      <TouchSurface
        onPress={openBody}
        accessibilityRole="button"
        accessibilityLabel="View weight trend"
      >
        <Card accent={accent}>
          <Stack direction="row" align="center">
            <Stack style={{ flex: 1 }} gap="xs">
              {title('Body weight')}
              <AppText variant="hero">{Number.isFinite(healthBody?.latestWeightKg) ? formatKg(healthBody!.latestWeightKg!) : '—'}</AppText>
              <AppText variant="micro" tone="muted">
                Last {days} days
              </AppText>
            </Stack>
            <View style={{ width: theme.sizes.weightSparkline }}>
              <LineChart
                label="Weight trend"
                height={theme.sizes.miniChart}
                showLabels={false}
                points={points}
              />
            </View>
          </Stack>
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'sleepWidget') {
    const night = healthSleep.find(
      (row) => row.date === healthToday || row.date === shiftDateStr(healthToday, -1),
    );
    // The current app starts at 8 h until a goal is saved, so the goal text and bar are always there.
    const savedGoal = goals?.data?.sleepGoalHours;
    const goal = savedGoal != null && savedGoal > 0 ? savedGoal : DEFAULT_SLEEP_GOAL_HOURS;
    const stages = night ? sleepStageLegend(night, theme.sleepStages) : [];
    const known = stages.reduce((sum, row) => sum + (row.hours ?? 0), 0);
    const waiting =
      handoff.status !== 'idle' && !hasLastNight(healthSleep, healthToday)
        ? (handoff.status as Exclude<OuraHandoffStatus, 'idle'>)
        : null;
    return (
      <Stack>
        <TouchSurface
          onPress={openBody}
          accessibilityRole="button"
          accessibilityLabel="View last night’s sleep"
        >
          <Card accent={accent}>
            <Stack direction="row" justify="space-between">
              <Stack gap="xs" style={{ flex: 1 }}>
                {title('Sleep')}
                <AppText variant="hero">
                  {night?.durationHours == null ? '—' : formatHoursMinutes(night.durationHours * 60)}
                  {night?.durationHours != null && (
                    <AppText variant="caption" tone="muted">
                      {' '}
                      / {goal}h goal
                    </AppText>
                  )}
                </AppText>
                {night?.sleepStart && night.sleepEnd && (
                  <AppText variant="caption" tone="muted">
                    {formatTimeOfDay(night.sleepStart, healthZone)} →{' '}
                    {formatTimeOfDay(sleepWokeEnd(night) ?? night.sleepEnd, healthZone)}
                  </AppText>
                )}
                <OuraStaleNote />
              </Stack>
              <Icon name="moon" color={theme.scores.sleep} />
            </Stack>
            {night?.durationHours != null && (
              <ProgressBar
                value={night.durationHours / goal}
                height={theme.spacing.xs + theme.spacing.xxs}
                gradient={sleepGoalBar.gradient}
                trackColor={sleepGoalBar.track}
              />
            )}
            {known > 0 && (
              <>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: 1,
                    height: theme.spacing.sm,
                    borderRadius: theme.radii.pill,
                    overflow: 'hidden',
                  }}
                >
                  {stages
                    .filter((row) => (row.hours ?? 0) > 0)
                    .map((row) => (
                      <View
                        key={row.label}
                        style={{ flex: row.hours!, backgroundColor: row.color }}
                      />
                    ))}
                </View>
                {/* One row, as the current app's is: the items shrink instead of wrapping. */}
                <Stack direction="row" gap="md">
                  {stages.map((row) => (
                    <Stack
                      key={row.label}
                      direction="row"
                      align="center"
                      gap="xs"
                      style={{ flexShrink: 1, minWidth: 0 }}
                    >
                      <View
                        style={{
                          width: theme.sizes.legendDot,
                          height: theme.sizes.legendDot,
                          backgroundColor: row.color,
                          borderRadius: theme.radii.pill,
                        }}
                      />
                      <AppText
                        variant="caption"
                        tone="muted"
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={SLEEP_LEGEND_MIN_FONT_SCALE}
                        style={{ flexShrink: 1 }}
                      >
                        {row.label}
                      </AppText>
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={SLEEP_LEGEND_MIN_FONT_SCALE}
                        style={{ fontWeight: '700', flexShrink: 1 }}
                      >
                        {row.text}
                      </AppText>
                    </Stack>
                  ))}
                </Stack>
              </>
            )}
            {waiting ? (
              <AppText variant="finePrint" tone="muted" accessibilityRole="alert">
                {handoffMessages[waiting]}
              </AppText>
            ) : (
              night?.sourceLabel && (
                <AppText variant="finePrint" tone="muted">
                  {night.sourceLabel}
                </AppText>
              )
            )}
          </Card>
        </TouchSurface>
        {(waiting === 'timeout' || waiting === 'not_opened') && (
          <AppButton title="Sync now" variant="ghost" onPress={handoff.syncNow} />
        )}
        {openMorning && <HomeSleepFeedback onCorrect={openMorning} />}
      </Stack>
    );
  }
  if (id === 'stepsWidget') {
    const weekly = goals?.data?.stepsGoalType === 'weekly';
    const value = weekly ? healthBody?.weekToDate?.steps : today?.steps;
    const goal = goals?.data?.stepsGoal == null ? null : goals.data.stepsGoal * (weekly ? 7 : 1);
    const rows = (healthBody?.recent ?? []).slice(0, 7).reverse();
    const max = Math.max(1, ...rows.map((row) => row.steps ?? 0));
    return (
      <TouchSurface onPress={openBody} accessibilityRole="button" accessibilityLabel="View steps">
        <Card accent={accent}>
          <Stack direction="row" justify="space-between">
            <Stack gap="xs">
              {title(weekly ? 'Steps (week)' : 'Steps')}
              <AppText variant="hero">
                {metricValue(value)}
                {goal !== null && (
                  <AppText variant="caption" tone="muted">
                    {' '}
                    / {formatCount(goal)}
                  </AppText>
                )}
              </AppText>
            </Stack>
            <Icon name="legs" tone="brand" />
          </Stack>
          <ProgressBar
            value={value != null && goal ? value / goal : 0}
            color={theme.tones.activity.foreground}
          />
          <Stack
            direction="row"
            gap="xs"
            align="flex-end"
            style={{ height: theme.sizes.stepsSparkline }}
          >
            {rows.map((row, index) => (
              <View
                key={row.date}
                accessibilityLabel={`${formatDateDisplay(row.date, 'weekday-date-long')}: ${row.steps ?? 'not recorded'} steps`}
                style={{
                  flex: 1,
                  height:
                    row.steps == null
                      ? theme.spacing.xxs
                      : Math.max(theme.spacing.xs, (row.steps / max) * theme.sizes.stepsSparkline),
                  borderRadius: theme.radii.small,
                  backgroundColor:
                    row.steps == null
                      ? theme.colors.border
                      : index === rows.length - 1
                        ? theme.colors.brand
                        : theme.colors.brandSurface,
                }}
              />
            ))}
          </Stack>
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'moodWidget') {
    const feel = answeredSleepFeelDisplay(healthCheckins[healthToday]);
    const logged = (
      <TouchSurface
        onPress={openReadiness}
        accessibilityRole="button"
        accessibilityLabel="Edit exercise readiness"
      >
        <Card accent={accent}>
          <Stack direction="row" align="center" justify="space-between">
            <Stack gap="xs" style={{ flex: 1 }}>
              {title('Exercise readiness')}
              {home.mood ? (
                <Stack direction="row" align="center">
                  <Icon
                    name={home.mood.energyLevel === 'pumped' ? 'power' : 'mind'}
                    color={theme.tones.checkin.foreground}
                  />
                  <Stack gap="xxs">
                    <AppText variant="label">
                      {
                        {
                          drained: 'Drained',
                          low: 'Low',
                          ok: 'OK',
                          good: 'Good',
                          pumped: 'Pumped',
                        }[home.mood.energyLevel]
                      }
                    </AppText>
                    {home.mood.soreMuscles.length > 0 && (
                      <AppText variant="micro" tone="muted">
                        Sore: {home.mood.soreMuscles.join(', ')}
                      </AppText>
                    )}
                  </Stack>
                </Stack>
              ) : (
                <>
                  <AppText variant="heading">How are you feeling?</AppText>
                  <AppText variant="finePrint" tone="muted">
                    Tap to log energy & soreness
                  </AppText>
                </>
              )}
            </Stack>
            <Icon name="mind" color={theme.tones.checkin.foreground} />
          </Stack>
          {feel != null && (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
                paddingTop: theme.spacing.md,
              }}
            >
              <SleepRatingRow feel={feel} />
            </View>
          )}
        </Card>
      </TouchSurface>
    );
    return (
      <ReadinessPromptCard
        openReadiness={openReadiness}
        logged={logged}
        rating={feel != null ? <SleepRatingRow feel={feel} /> : null}
      />
    );
  }
  if (id === 'acwrWidget') {
    const data = load?.data;
    const band =
      data?.acwr != null
        ? acwrBandByKey(data.interpretation as Parameters<typeof acwrBandByKey>[0])
        : null;
    return (
      <TouchSurface
        onPress={openTraining}
        accessibilityRole="button"
        accessibilityLabel="View training load"
      >
        <Card accent={accent}>
          {title('ACWR')}
          <Stack direction="row" align="center">
            <AppText variant="hero">{formatRatio(data?.acwr)}</AppText>
            <AppText variant="caption" tone="muted">
              {band?.label ?? (data ? 'Need more data' : '—')}
            </AppText>
          </Stack>
          <AppText variant="micro" tone="muted">
            Acute : chronic workload ratio
          </AppText>
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'muscleStatusWidget') {
    const fatigued = [...(recovery?.data?.muscles ?? [])].sort((a, b) => a.pct - b.pct).slice(0, 6);
    return (
      <TouchSurface
        onPress={openTraining}
        accessibilityRole="button"
        accessibilityLabel="View muscle status"
      >
        <Card accent={accent}>
          {title('Muscle status')}
          {fatigued.length ? (
            fatigued.map((row) => (
              <Stack key={row.muscle} gap="xxs">
                <Stack direction="row" justify="space-between">
                  <AppText variant="micro" tone="muted">
                    {row.muscle}
                  </AppText>
                  <AppText variant="micro" tone="muted">
                    {Math.round(row.pct)}%
                  </AppText>
                </Stack>
                <ProgressBar value={row.pct / 100} color={bandColor(recoveryBand(row.pct).color, theme.status)} />
              </Stack>
            ))
          ) : (
            <AppText variant="caption" tone="muted">
              No recent training data
            </AppText>
          )}
        </Card>
      </TouchSurface>
    );
  }
  if (id === 'hrChartWidget') {
    return (
      <TouchSurface
        onPress={openBody}
        accessibilityRole="button"
        accessibilityLabel="View heart rate chart"
      >
        <Card accent={accent}>
          {title('Heart rate · Today')}
          <HrDayCard embedded showEstimated color={accent} />
        </Card>
      </TouchSurface>
    );
  }
  return null;
}
function HomeSleepFeedback({ onCorrect }: { onCorrect: () => void }) {
  const { today: healthToday, store: healthStore } = useHealthClock();
  const healthSleep = useHealthSleep();
  const { theme } = useTheme();
  const state = useWorkoutResource(verdictSpec(healthToday));
  const verdict = state.data?.verdict;
  if (hidesSleepVerdict(healthSleep, healthToday) || !verdict) {
    return null;
  }
  const { line, prominent } = verdictCopy(verdict);
  return (
    <Stack gap="xxs">
      <AppText variant={prominent ? 'caption' : 'finePrint'} tone={prominent ? undefined : 'muted'}>
        {line}
      </AppText>
      {/* sleep-verdict-note.tsx: a small underlined link under the line, left-aligned, muted 12 px
          semibold, on a 44 px row; not a centred brand button (#2903). */}
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          // Record the disagreement first and never let a failed record stop the sheet opening;
          // the correction that matters is the value the check-in saves.
          void healthStore?.respondToVerdict(healthToday, 'corrected').catch(() => {});
          onCorrect();
        }}
        style={{
          alignSelf: 'flex-start',
          minHeight: theme.sizes.touchTarget,
          justifyContent: 'center',
        }}
      >
        <AppText
          variant="caption"
          tone="muted"
          style={{ fontWeight: '600', textDecorationLine: 'underline' }}
        >
          That’s wrong
        </AppText>
      </Pressable>
    </Stack>
  );
}
export const HomeMetricTiles = memo(HomeMetricTilesImpl);
