import { mealTimeText } from '../data/meal-line';
import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { plannedMealRecorded } from '../data/recorded-meals';
import { logPlanMeal as logPlan } from '../data/log-plan-meal';
import { EstimatedMeals } from './EstimatedMeals';
import type { EstimateRequest } from '../data/estimated-meals';
import { knownTrainingDay, nextSessionSpec } from '../data/next-session';
import { usePlanEstimates } from '../usePlanEstimates';
import {
  daysBetweenDateStrs,
  secondsSinceLocalMidnight,
  toAestDay,
} from '@trainingai/shared/date-utils';
import { planMealTypeId } from '@trainingai/shared/nutrition/meal-type-for-time';
import { rescaleRemaining } from '@trainingai/shared/nutrition/plan-rescale';
import { randomUUID } from 'expo-crypto';
import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import {
  AppButton,
  AppText,
  Badge,
  Card,
  Disclosure,
  Icon,
  ListRow,
  Skeleton,
  Stack,
  StatusIndicator,
  ExpanderRow,
} from '../../../shared/ui';
import { resourceWaiting } from '../../workouts/data/resource-wait';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { energySpec } from '../../health/data/models';
import { MacroLine } from '../../nutrition/components/NutritionElements';
import { IngredientName } from '../../nutrition/components/IngredientName';
import { planSpec, totals, type MealPlan } from '../../nutrition/data/models';
import { useNutrition } from '../../nutrition/data/NutritionProvider';
import { ingredientItems, recipeDuplicate } from '../../nutrition/data/recipes';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { saveErrorMessage } from '../../nutrition/data/food-values';
type Nutrition = ReturnType<typeof useNutrition>;
type Meal = MealPlan['variants'][number]['meals'][number];
export async function logPlanMeal(n: Nutrition, m: Meal, date: string, _plan?: MealPlan) {
  // Logging a meal whose estimate is on the books ends that estimate with it (#2123).
  const estimated =
    n.date === date &&
    n.view.answers.some((a) => a.planMealId === m.id && a.answer === 'estimated');
  await logPlan(n, m, date, randomUUID, {
    clearEstimateFor: estimated ? m.id : undefined,
  });
}
export async function savePlanMeal(n: Nutrition, m: Meal) {
  if (!n.store || !m.id || !m.ingredients.length) {
    return;
  }
  const view = n.store.view(n.date);
  const linked = view.planLinks[m.id] ?? m.savedMealId;
  if (linked && view.meals.some((meal) => meal.id === linked)) {
    return;
  }
  const items = ingredientItems(m.ingredients, 1, randomUUID);
  const duplicate = recipeDuplicate(m.name, 1, items, view.foods, view.meals);
  const id =
    duplicate?.id ??
    (await n.store.saveMeal(
      {
        name: m.name,
        servings: 1,
        mealTypeIds: m.mealTypeId ? [m.mealTypeId] : [],
        items: items.map((i) => ({
          foodItemId: i.foodItemId,
          quantityMultiplier: i.quantityMultiplier,
        })),
      },
      n.today,
      items.flatMap((i) =>
        i.food ? [{ ...i.food, source: 'ai', quantityMultiplier: 1 }] : [],
      ),
    ));
  await n.store.queueHttp('plan-link', n.today, { planMealId: m.id, savedMealId: id });
}
export function ActiveMealPlan({
  date,
  onManage,
  onSetup,
  onStepByStep,
  onLogFood,
  estimateRequest,
  foodsRow,
  children,
}: {
  date: string;
  /** The day's meals, which stand between the estimated ones and the plan (#4146). */
  children?: ReactNode;
  /** The "My foods" row, which shares a card with the plan's row (#4146). */
  foodsRow?: ReactNode;
  onManage: (plan?: MealPlan) => void;
  onSetup: (plan?: MealPlan) => void;
  /** The stepper, offered beside the coach conversation when there is no plan yet. */
  onStepByStep?: () => void;
  /** Opens the food logger on a meal group, for "Add extras" and "Search all foods" (#2123). */
  onLogFood?: (mealTypeId: string, tab?: 'search') => void;
  /** A reminder's action or tap on an estimated meal, to answer or open its sheet (#2123). */
  estimateRequest?: EstimateRequest | null;
}) {
  const n = useNutrition(date);
  const resources = useWorkoutResources();
  const state = useWorkoutResource(planSpec);
  const energy = useWorkoutResource(energySpec(date));
  const rec = useWorkoutResource(nextSessionSpec, date === n.today);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const plan = state.data?.plans.find((p) => p.id === state.data?.activePlanId);
  const knownTraining = date !== n.today ? undefined : knownTrainingDay(rec.data);
  const variant =
    plan?.variants.find((v) => v.dayType === 'all') ??
    plan?.variants.find((v) => v.dayType === (knownTraining ? 'training' : 'rest')) ??
    plan?.variants[0];
  // #3650: today's unlogged plan meals are assumed eaten once their slot is over, as the current
  // app's plan card does when it loads.
  usePlanEstimates(n, date, plan, knownTraining);
  const hour = secondsSinceLocalMidnight(n.timezone) / 3600;
  const logged = (m: Meal) =>
    plannedMealRecorded(m, n.view.logs, n.view.mealTypes);
  const answer = (m: Meal) => n.view.answers.find((a) => a.planMealId === m.id);
  const skipped = (m: Meal) => {
    const type = planMealTypeId(
      { ...m, mealTypeId: m.mealTypeId ?? null, suggestedTime: m.suggestedTime ?? null },
      n.view.mealTypes,
    );
    return !!type && n.view.mealStatuses[type] === 'skipped';
  };
  const declined = (m: Meal) => answer(m) != null && answer(m)?.answer !== 'estimated';
  const eligible = (variant?.meals ?? []).filter((m) => {
    const start = m.suggestedTime
      ? Number(m.suggestedTime.split(':')[0])
      : n.view.mealTypes.find((t) => t.id === m.mealTypeId)?.timeStartHour;
    const type = planMealTypeId(m, n.view.mealTypes);
    return (
      !!type &&
      n.view.mealStatuses[type] !== 'recorded' &&
      m.ingredients.length &&
      !logged(m) &&
      !declined(m) &&
      !skipped(m) &&
      (date < n.today || (date === n.today && start != null && start <= hour))
    );
  });
  // #3730: the remaining meals re-balanced against what was eaten, as the current app's plan card
  // does (`components/nutrition/meal-plan-section.tsx`). Read time only: the stored plan is never
  // rewritten, and every number falls back to the planned one when this returns null. `eaten` is
  // logged food only, absent on a day with no logs, matching the current app's input.
  const rescale = variant
    ? rescaleRemaining({
        meals: variant.meals,
        target: {
          calories: variant.targetCalories,
          proteinG: variant.targetProteinG,
          carbsG: variant.targetCarbsG,
          fatG: variant.targetFatG,
        },
        eaten: n.view.logs.length ? totals(n.view.logs) : undefined,
        loggedPositions: new Set(variant.meals.filter(logged).map((m) => m.position)),
        declinedMealIds: new Set(
          variant.meals.filter(declined).flatMap((m) => (m.id ? [m.id] : [])),
        ),
        isToday: date === n.today,
      })
    : null;
  async function action(fn: () => Promise<void>) {
    if (guard.current) {
      return;
    }
    guard.current = true;
    setBusy(true);
    try {
      await fn();
      setError(null);
    } catch (cause) {
      setError(saveErrorMessage(cause, 'Could not save this change.'));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const last = plan?.lastReviewedAt ?? plan?.generatedAt;
  const overdue = last
    ? daysBetweenDateStrs(toAestDay(new Date(last), n.timezone), n.today) >= 28
    : false;
  // The plan read is still in flight: hold the card's place rather than offer to build a plan.
  let below: ReactNode;
  if (!plan && resourceWaiting(state)) {
    below = (
      <>
        {foodsRow && <Card padded={false}>{foodsRow}</Card>}
        <PlanPlaceholder />
      </>
    );
  } else if (!plan || !variant) {
    below = <BuildPlanPrompt foodsRow={foodsRow} onSetup={() => onSetup()} onStepByStep={onStepByStep} />;
  } else {
    below = (
      <>
        {foodsRow && <Card padded={false}>{foodsRow}</Card>}
        {overdue && (
          <Card>
            <AppText variant="heading">Time to review your meal plan</AppText>
            <AppText tone="muted">
              {energy.data?.target?.recommendedKcal == null
                ? 'Current target advice is unavailable; review whether the meals still suit you.'
                : Math.abs(energy.data.target.recommendedKcal - plan.targetCalories) > 100
                  ? `Rebuilding would use ${formatKcal(energy.data.target.recommendedKcal)}/day, ${energy.data.target.recommendedKcal > plan.targetCalories ? 'up' : 'down'} from ${formatCount(plan.targetCalories)}.`
                  : 'The target has not moved much. Rebuild if the meals no longer suit you.'}
            </AppText>
            <Stack direction="row">
              <AppButton title="Rebuild plan" onPress={() => onSetup(plan)} />
              <AppButton
                title="Keep this plan"
                variant="secondary"
                busy={busy}
                onPress={() =>
                  void action(async () => {
                    await resources!.write('POST', `${planSpec.path}/${plan.id}/review`, {}, [
                      planSpec.path,
                    ]);
                    state.refresh();
                  })
                }
              />
            </Stack>
          </Card>
        )}
        <Card>
          <>
            <Stack direction="row" align="center" justify="space-between">
              <AppText variant="heading" style={{ flex: 1 }}>
                {plan.name}
              </AppText>
              <StatusIndicator
                label="Active meal plan"
                busy={busy || state.loading}
                error={error ?? state.error}
                onRetry={state.refresh}
              />
            </Stack>
            <MacroLine
              value={{
                calories: variant.targetCalories,
                proteinG: variant.targetProteinG,
                carbsG: variant.targetCarbsG,
                fatG: variant.targetFatG,
              }}
            />
            {plan.variants.some((v) => v.dayType !== 'all') && (
              <AppText variant="caption" tone="muted">
                {knownTraining === undefined
                  ? 'Day type unknown · showing rest-day plan'
                  : knownTraining
                    ? 'Training-day plan'
                    : 'Rest-day plan'}
              </AppText>
            )}
            <AppText variant="caption" tone="muted">
              Planned meals count only when you confirm what you ate. Unrecorded and skipped
              meals are excluded.
            </AppText>
            {/* The floor sentence: shown only when the plan can no longer be met as written. */}
            {rescale?.note && (
              <AppText variant="caption" tone="muted">
                {rescale.note}
              </AppText>
            )}
            {!!eligible.length && (
              <AppButton
                title="Log planned meals I ate"
                variant="secondary"
                busy={busy}
                onPress={() =>
                  void action(async () => {
                    for (const m of eligible) {
                      await logPlanMeal(n, m, date, plan);
                    }
                  })
                }
              />
            )}
            <ExpanderRow
              title={expanded ? 'Hide planned meals' : 'Show planned meals'}
              expanded={expanded}
              onPress={() => setExpanded(!expanded)}
            />
            {expanded &&
              variant.meals.map((m) => {
                const saved = m.id ? (n.view.planLinks[m.id] ?? m.savedMealId) : m.savedMealId;
                const adjusted = rescale?.byPosition.get(m.position);
                return (
                  <Card key={m.id ?? m.position}>
                    <AppText variant="label">{m.name}</AppText>
                    {/* The planned figure stays beside the re-balanced one, as in the current app:
                        the plan itself has not changed. */}
                    <AppText variant="caption" tone="muted">
                      {mealTimeText(m.suggestedTime) ? `${mealTimeText(m.suggestedTime)} · ` : ''}
                      {adjusted ? (
                        <>
                          <AppText variant="caption" tone="brand" style={{ fontWeight: '600' }}>
                            {formatKcal(adjusted.calories)}
                          </AppText>{' '}
                          (planned {formatCount(m.targetCalories)})
                        </>
                      ) : (
                        `${formatKcal(m.targetCalories)} target`
                      )}
                    </AppText>
                    {adjusted && (
                      <AppText variant="caption" tone="muted">
                        {adjusted.proteinG}P · {adjusted.carbsG}C · {adjusted.fatG}F
                      </AppText>
                    )}
                    <Badge
                      label={
                        logged(m)
                          ? 'Logged'
                          : skipped(m)
                            ? 'Skipped'
                            : declined(m)
                              ? 'Not this meal'
                              : answer(m)?.answer === 'estimated'
                                ? 'Not recorded · estimated'
                                : 'Planned'
                      }
                    />
                    <Stack direction="row" wrap>
                      <AppButton
                        title={logged(m) ? 'Logged' : 'I ate this'}
                        variant="secondary"
                        busy={busy}
                        disabled={logged(m) || skipped(m) || !m.ingredients.length}
                        onPress={() => void action(() => logPlanMeal(n, m, date, plan))}
                      />
                      <AppButton
                        title={declined(m) ? 'Undo decline' : 'Not this meal'}
                        variant="ghost"
                        busy={busy}
                        disabled={logged(m) || !m.id}
                        onPress={() =>
                          void action(() =>
                            n.store!.enqueue([
                              {
                                domain: 'plan_meal_answers',
                                date,
                                payload: {
                                  planMealId: m.id!,
                                  logDate: date,
                                  ...(declined(m) ? { deleted: true } : {}),
                                },
                              },
                            ]),
                          )
                        }
                      />
                      <AppButton
                        title={
                          saved && n.view.meals.some((x) => x.id === saved)
                            ? 'In My foods'
                            : 'Save'
                        }
                        variant="ghost"
                        busy={busy}
                        disabled={!!saved && n.view.meals.some((x) => x.id === saved)}
                        onPress={() => void action(() => savePlanMeal(n, m))}
                      />
                    </Stack>
                    <Disclosure title="Ingredients">
                      {m.ingredients.map((i, index) => (
                        <IngredientName
                          key={index}
                          variant="caption"
                          text={`${i.name} · ${i.weightG} g`}
                          estimated={i.estimated}
                        />
                      ))}
                    </Disclosure>
                  </Card>
                );
              })}
            {expanded && (
              <AppButton
                title="Save all to My foods"
                variant="secondary"
                busy={busy}
                onPress={() =>
                  void action(async () => {
                    for (const m of variant.meals) {
                      await savePlanMeal(n, m);
                    }
                  })
                }
              />
            )}
            <AppButton title="Manage plan" variant="surface" onPress={() => onManage(plan)} />
          </>
        </Card>
      </>
    );
  }
  // One place each for the three, so a meal card stays as it is while the plan arrives.
  return (
    <>
      {plan && variant && onLogFood ? (
        <EstimatedMeals
          date={date}
          n={n}
          meals={variant.meals}
          recorded={logged}
          request={estimateRequest}
          onLogFood={onLogFood}
        />
      ) : null}
      {children}
      {below}
    </>
  );
}

/** Holds the active plan card's place while the plans read is in flight (#4343). */
function PlanPlaceholder() {
  const { theme } = useTheme();
  return (
    <Card accessibilityLabel="Loading meal plan" accessibilityState={{ busy: true }}>
      <Skeleton style={{ height: theme.sizes.chartHeight * 2 }} />
    </Card>
  );
}

/** No plan yet: the "Meal plan" row beside "My foods", and the stepper as an underlined link. */
function BuildPlanPrompt({
  foodsRow,
  onSetup,
  onStepByStep,
}: {
  foodsRow?: ReactNode;
  onSetup: () => void;
  onStepByStep?: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Card padded={false}>
      {foodsRow}
      <View style={foodsRow ? { borderTopWidth: 1, borderColor: theme.colors.border } : undefined}>
        <ListRow
          title="Meal plan"
          subtitle="Build one with your coach"
          leading={<Icon name="foods" tone="muted" size={theme.sizes.iconCompact} />}
          onPress={onSetup}
          divider={false}
        />
      </View>
      {onStepByStep && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Prefer the step-by-step setup?"
          onPress={onStepByStep}
          style={{
            minHeight: theme.sizes.touchTarget,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: theme.spacing.lg,
          }}
        >
          <AppText
            variant="weekTileDelta"
            tone="muted"
            style={{ textDecorationLine: 'underline' }}
          >
            Prefer the step-by-step setup?
          </AppText>
        </Pressable>
      )}
    </Card>
  );
}
