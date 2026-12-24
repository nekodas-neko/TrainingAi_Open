import { waterTileCaption } from '../../health/data/water-entry';
import { NutritionRecordsCard } from '../components/NutritionRecordsCard';
import { randomUUID } from 'expo-crypto';
import { useUndo } from '../../../shared/ui/undo/UndoProvider';
import { useReducedMotion } from '../../../shared/ui/useReducedMotion';
import { layoutMotion } from '../../../shared/ui/layoutMotion';
import { feedback } from '../../../integrations/feedback/haptics';
import {
  formatDateDisplay,
  secondsSinceLocalMidnight,
  shiftDateStr,
} from '@trainingai/shared/date-utils';
import { formatKcal } from '@trainingai/shared/format/number';
import { mealTypeForHour } from '@trainingai/shared/nutrition/meal-type-for-time';
import { QUANTITY_MULTIPLIER_MAX, QUANTITY_MULTIPLIER_MIN } from '@trainingai/shared/nutrition/quantity-bounds';
import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import { reloadDayOnResume } from '../data/reconnect';
import { PanResponder, View } from 'react-native';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  AppButton,
  ActionMenu,
  AppText,
  Card,
  Disclosure,
  Icon,
  IconButton,
  ListRow,
  Notice,
  NumericStepper,
  PageLayout,
  Picker,
  ReadyContent,
  Sheet,
  Skeleton,
  Stack,
  SwipeDelete,
  TabPanel,
  Thumbnail,
} from '../../../shared/ui';
import { MetricLogSheet } from '../../health/components/MetricLogSheet';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { overlayBody } from '../../health/data/HealthStore';
import { energySpec } from '../../health/data/models';
import { ActiveMealPlan, MealPlansSheet } from '../../meal-plans/components/MealPlansSheet';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { EndOfDaySheet } from '../components/EndOfDaySheet';
import { reviewName } from '../data/day-digest';
import { FoodLogger } from '../components/FoodLogger';
import { WaterButton } from '../components/WaterButton';
import type { EstimateRequest } from '../../meal-plans/data/estimated-meals';
import { FoodLoggingComplete } from '../components/FoodLoggingComplete';
import { MealSectionHeader } from '../components/MealSectionHeader';
import { MacroLine, MealMacroLine, NutritionStatus } from '../components/NutritionElements';
import { foodAmount } from '../data/display';
import { parseDecimalInput } from '../../../shared/decimal-input';
import { saveErrorMessage } from '../data/food-values';
import { editedServings } from '../data/quantities';
import { NutritionEnergyCard } from '../components/NutritionEnergyCard';
import { NutritionSettings, NutritionTargets } from '../components/NutritionSettings';
import { RecipesSheet } from '../components/RecipesSheet';
import { SupplementsSection } from '../components/SupplementsSection';
import { WeeklyNutrition } from '../components/WeeklyNutrition';
import { resourceWaiting } from '../../workouts/data/resource-wait';
import { nutritionDayReady } from '../data/day-gate';
import {
  useNutritionBase,
  useNutritionSelector,
  useNutritionView,
} from '../data/NutritionProvider';
import { pressLock } from '../data/press-guards';
import {
  type FoodLog,
  type MealPlan,
  type SavedMeal,
  adherenceSpec,
  planSpec,
  totals,
  weeklySpec,
} from '../data/models';
import { SignInCard } from '../../account/components/SignIn';
/** The lock key for a meal group's logs: the group id, else the first log. */
const groupKey = (logs: readonly FoodLog[]) => logs[0].mealGroupId ?? logs[0].id;
function NutritionScreenImpl({
  openCoach,
  openAccount,
  reviewRequest,
  dateRequest,
  estimateRequest,
}: {
  openCoach?: () => void;
  openAccount: () => void;
  reviewRequest?: { count: number; date?: string };
  dateRequest?: { date: string; count: number };
  /** A reminder's action on an estimated meal (#2123); shown on its own day. */
  estimateRequest?: (EstimateRequest & { date: string }) | null;
}) {
  const n0 = useNutritionBase();
  const [date, setDate] = useState(n0.today);
  // Slices, not the whole store: a status publish that changes none of these does not render the
  // screen, so it does not walk its children (#4791).
  const view = useNutritionView(date);
  const loaded = useNutritionSelector((s) => s.loaded);
  const errors = useNutritionSelector((s) => s.errors);
  const ready = useNutritionSelector((s) => s.ready);
  const error = useNutritionSelector((s) => s.error);
  const denied = useNutritionSelector((s) => s.denied);
  const n = useMemo(
    () => ({
      store: n0.store,
      today: n0.today,
      timezone: n0.timezone,
      connected: !!n0.store,
      view,
      loaded,
      errors,
      ready,
      error,
      denied,
      refresh: async (manual = false) => {
        await n0.store?.refreshAll(date, manual);
      },
    }),
    [n0.store, n0.today, n0.timezone, view, loaded, errors, ready, error, denied, date],
  );
  const refreshNutrition = useCallback(
    async () => {
      await n0.store?.refreshAll(date, false);
    },
    [n0.store, date],
  );
  const openGoals = useCallback(() => setModal('goals'), []);
  // The store handle and today's water alone: a health publish of anything else leaves the Nutrition
  // day alone (#4952). The water is a number, so it re-renders only when the figure changes.
  const { store: healthStore } = useHealthClock();
  const waterMl = useHealthSelector((state, clock) =>
    state.denied ? null : (overlayBody(state.body, state.operations, clock.today)?.today?.waterMl ?? null),
  );
  const { theme } = useTheme();
  const [planSeed, setPlanSeed] = useState<MealPlan | null>(null);
  const [setupPlan, setSetupPlan] = useState(false);
  const [modal, setModal] = useState<
    'settings' | 'recipes' | 'plans' | 'review' | 'goals' | 'water' | null
  >(null);
  const handledReview = useRef(0);
  const handledDate = useRef(0);
  useEffect(() => {
    if (dateRequest && dateRequest.count > handledDate.current) {
      handledDate.current = dateRequest.count;
      setDate(dateRequest.date);
      setModal(null);
    }
  }, [dateRequest]);
  const handledEstimate = useRef<string | null>(null);
  useEffect(() => {
    if (estimateRequest && handledEstimate.current !== estimateRequest.id) {
      handledEstimate.current = estimateRequest.id;
      setDate(estimateRequest.date);
      setModal(null);
    }
  }, [estimateRequest]);
  // The review's own day: the screen's date moves on at midnight, an open review does not (#5089).
  const [reviewDate, setReviewDate] = useState(date);
  useEffect(() => {
    if (reviewRequest && reviewRequest.count > handledReview.current) {
      handledReview.current = reviewRequest.count;
      const day = reviewRequest.date ?? n0.today;
      setDate(day);
      setReviewDate(day);
      setModal('review');
    }
  }, [reviewRequest, n0.today]);
  const [logger, setLogger] = useState<string | null>(null);
  const [loggerTab, setLoggerTab] = useState<'search' | undefined>();
  const [library, setLibrary] = useState(false);
  const [edit, setEdit] = useState<FoodLog | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [bucket, setBucket] = useState('');
  const undo = useUndo();
  const reduced = useReducedMotion();
  const deleting = useRef(new Set<string>());
  const [foodActions, setFoodActions] = useState<FoodLog | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [recipeSelected, setRecipeSelected] = useState<SavedMeal | null>(null);
  const [groupEdit, setGroupEdit] = useState<FoodLog[] | null>(null);
  const [groupScale, setGroupScale] = useState('1');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const previousToday = useRef(n0.today);
  const [manualRefresh, setManualRefresh] = useState(false);
  const energy = useWorkoutResource(energySpec(date));
  // Only the phone's own state gates the day; the server reads fill their own cards (#4343).
  const contentReady = nutritionDayReady({
    date,
    today: n.today,
    loaded: n.loaded,
    errors: n.errors,
  });
  useEffect(() => {
    setDate((d) => (d === previousToday.current ? n0.today : d));
    previousToday.current = n0.today;
  }, [n0.today]);
  useEffect(() => {
    void refreshNutrition();
    void healthStore?.refresh();
  }, [refreshNutrition, healthStore]);
  // Only while this tab is in view: a hidden tab's effects are torn down (#4468).
  useEffect(() => {
    const listener = reloadDayOnResume(n.store, date);
    return () => listener.remove();
  }, [n.store, date]);
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 25 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) > 50) {
            setDate((previous) => {
              const next = shiftDateStr(previous, g.dx < 0 ? 1 : -1);
              return next <= n0.today ? next : previous;
            });
          }
        },
      }),
    [n0.today],
  );
  const available =
    n.ready &&
    ['mealTypes', 'meals', 'targets', 'logs:' + date].every(
      (key) => n.loaded.includes(key) || n.errors[key],
    );
  const chosen =
    mealTypeForHour(
      n.view.mealTypes as never,
      Math.floor(secondsSinceLocalMidnight(n.timezone) / 3600),
    ) ??
    n.view.mealTypes[0]?.id ??
    '';
  // #4431. Every write behind these buttons is locked by what it acts on (a log id, a meal): a
  // second press on the same thing while the first is in flight does nothing, so Duplicate cannot
  // log twice. A press on a different thing still runs.
  const changing = useRef(pressLock()).current;
  function change(key: string, fn: () => Promise<unknown>) {
    return changing(async () => {
      try {
        await fn();
        setActionError(null);
      } catch (cause) {
        setActionError(saveErrorMessage(cause, 'Could not save this change.', { food: true }));
      }
    }, key);
  }
  function openFood(log: FoodLog) {
    setEdit(log);
    setQuantity(String(log.quantityMultiplier));
    setQuantityError(null);
    setBucket(log.mealTypeId);
  }
  async function removeFood(logs: FoodLog[]) {
    const store = n.store;
    if (!store || logs.some((log) => deleting.current.has(log.id))) return;
    logs.forEach((log) => deleting.current.add(log.id));
    const recovery = logs.map((log) => ({ ...log, id: randomUUID() }));
    try {
      await undo.perform({
        key: `food:${logs
          .map((log) => log.id)
          .sort()
          .join(',')}`,
        label: logs.length > 1 ? 'Meal deleted' : `${logs[0].foodItem.name} deleted`,
        apply: async () => {
          layoutMotion(reduced);
          await store.removeLogs(logs);
        },
        revert: async () => {
          layoutMotion(reduced);
          await store.restoreLogs(recovery);
        },
      });
    } finally {
      logs.forEach((log) => deleting.current.delete(log.id));
    }
  }
  function foodRow(log: FoodLog) {
    return (
      <SwipeDelete
        key={log.id}
        label={log.foodItem.name}
        onEdit={() => openFood(log)}
        onDelete={() => void removeFood([log])}
      >
        <ListRow
          density="compact"
          leading={<Thumbnail uri={log.foodItem.imageDataUri} label={log.foodItem.name} />}
          title={log.foodItem.name}
          subtitle={`${log.foodItem.brand ?? ''}${log.foodItem.brand ? ' · ' : ''}${foodAmount(log)}`}
          onPress={() => openFood(log)}
          onLongPress={() => {
            feedback('impact');
            setFoodActions(log);
          }}
          trailing={<AppText variant="caption">{formatKcal(log.calories)}</AppText>}
        />
      </SwipeDelete>
    );
  }
  return (
    <PageLayout
      fillBottom
      title="Nutrition"
      subtitle={
        <Stack direction="row" align="center" gap="xxs">
          <View {...swipe.panHandlers}>
            <AppText variant="body" tone="muted">
              {date === n.today
                ? 'Today'
                : date === shiftDateStr(n.today, -1)
                  ? 'Yesterday'
                  : formatDateDisplay(date, 'long')}
            </AppText>
          </View>
          {/* The 48 dp hit areas overlap the title's gap so the band stays as tall as the text. */}
          <Stack
            direction="row"
            gap="none"
            style={{ marginVertical: -(theme.sizes.touchTarget - theme.spacing.xl) / 2 }}
          >
            <IconButton
              icon="back"
              label="Previous day"
              onPress={() => setDate(shiftDateStr(date, -1))}
            />
            <IconButton
              icon="forward"
              label="Next day"
              disabled={date >= n.today}
              onPress={() => setDate(shiftDateStr(date, 1))}
            />
          </Stack>
        </Stack>
      }
      actions={
        <>
          <NutritionStatus date={date} />
          <IconButton
            icon="settings"
            label="Nutrition settings"
            onPress={() => setModal('settings')}
          />
        </>
      }
    >
      <View style={{ flex: 1, paddingHorizontal: theme.spacing.lg }}>
        <TabPanel
          key={date}
          onRefresh={() => {
            setManualRefresh(true);
            void Promise.all([
              n.refresh(true),
              healthStore?.refresh(true),
              ...[energySpec(date), planSpec, weeklySpec, adherenceSpec].map((spec) =>
                energy.resources?.load<unknown>(spec, true),
              ),
            ]).finally(() => setManualRefresh(false));
          }}
          refreshing={manualRefresh}
        >
          {!n.connected || n.denied ? (
            <SignInCard
              otherwise={
                <>
                  <AppText>Sign in to load your nutrition records.</AppText>
                  <AppButton title="Sign in" onPress={openAccount} />
                </>
              }
            />
          ) : !n.ready && n.error ? (
            <NutritionRecordsCard error={n.error} reopen={() => n.store?.initialize()} />
          ) : available ? (
            <ReadyContent
              key={date}
              ready={contentReady}
              placeholder={
                <Stack testID="first-paint-placeholder">
                  {[0, 1, 2].map((i) => (
                    <Card key={i}>
                      <Skeleton
                        style={{
                          height:
                            i === 0 ? theme.sizes.chartHeight * 2 : theme.sizes.chartHeight,
                        }}
                      />
                    </Card>
                  ))}
                </Stack>
              }
            >
              <NutritionEnergyCard date={date} onGoals={openGoals} />
              {date === n.today && (
                <Stack direction="row" gap="sm">
                  <AppButton
                    title="Log food"
                    icon="plus"
                    disabled={!chosen}
                    onPress={() => {
                      setLibrary(false);
                      setLogger(chosen);
                    }}
                    style={{ flex: 1 }}
                  />
                  <WaterButton amount={waterTileCaption(waterMl)} onPress={() => setModal('water')} />
                </Stack>
              )}
              {n.view.mealTypes.map((mt) => {
                const rows = n.view.logs.filter((log) => log.mealTypeId === mt.id);
                const grouped = new Map<string, FoodLog[]>();
                for (const row of rows) {
                  const key = row.mealGroupId ?? row.id;
                  grouped.set(key, [...(grouped.get(key) ?? []), row]);
                }
                return (
                  <Card key={mt.id} padded={false}>
                    <MealSectionHeader
                      name={mt.name}
                      status={n.view.mealStatuses[mt.id] ?? 'not_recorded'}
                      calories={rows.length ? totals(rows).calories : undefined}
                      expanded={!collapsed.includes(mt.id)}
                      onToggle={
                        rows.length
                          ? () => {
                              layoutMotion(reduced);
                              setCollapsed((previous) =>
                                previous.includes(mt.id)
                                  ? previous.filter((id) => id !== mt.id)
                                  : [...previous, mt.id],
                              );
                            }
                          : undefined
                      }
                      onAdd={() => {
                        layoutMotion(reduced);
                        setCollapsed((previous) => previous.filter((id) => id !== mt.id));
                        setLibrary(false);
                        setLogger(mt.id);
                      }}
                      onSkip={(skipped) =>
                        change(`meal:${mt.id}`, () => n.store!.setMealSkipped(mt.id, date, skipped))
                      }
                    />
                    <Stack
                      gap="none"
                      style={{
                        borderTopWidth: rows.length && !collapsed.includes(mt.id) ? 1 : 0,
                        borderTopColor: theme.colors.border,
                      }}
                    >
                      {!collapsed.includes(mt.id) && rows.length > 0
                        ? [...grouped.entries()].map(([key, logs]) =>
                            logs.length > 1 && logs[0].mealGroupId ? (
                              <Disclosure
                                key={key}
                                title={
                                  n.view.meals.find((m) => m.id === logs[0].savedMealId)
                                    ?.name ??
                                  logs[0].mealGroupName ??
                                  'Meal'
                                }
                              >
                                <Stack>
                                  <AppButton
                                    title="Edit meal portion"
                                    variant="ghost"
                                    onPress={() => {
                                      setGroupEdit(logs);
                                      setGroupScale('1');
                                      setBucket(logs[0].mealTypeId);
                                    }}
                                  />
                                  {logs.map(foodRow)}
                                  {/* A group that is the whole meal is the line below it. */}
                                  {grouped.size > 1 && <MacroLine value={totals(logs)} />}
                                </Stack>
                              </Disclosure>
                            ) : (
                              foodRow(logs[0])
                            ),
                          )
                        : null}
                    </Stack>
                    {rows.length > 1 && !collapsed.includes(mt.id) && (
                      <Stack style={{ padding: theme.spacing.md }}>
                        <MealMacroLine value={totals(rows)} />
                      </Stack>
                    )}
                  </Card>
                );
              })}
              {date === n.today && (
                <>
                  <ActiveMealPlan
                    date={date}
                    foodsRow={
                      <ListRow
                        title="My foods"
                        leading={<Icon name="foods" tone="muted" size={theme.sizes.iconCompact} />}
                        onPress={() => {
                          setLibrary(true);
                          setLogger(chosen);
                        }}
                        divider={false}
                      />
                    }
                    estimateRequest={estimateRequest?.date === date ? estimateRequest : null}
                    onLogFood={(mealTypeId, tab) => {
                      setLibrary(false);
                      setLoggerTab(tab);
                      setLogger(mealTypeId);
                    }}
                    onManage={(plan) => {
                      setPlanSeed(plan ?? null);
                      setSetupPlan(false);
                      setModal('plans');
                    }}
                    onStepByStep={() => {
                      setPlanSeed(null);
                      setSetupPlan(true);
                      setModal('plans');
                    }}
                    onSetup={(plan) => {
                      setPlanSeed(plan ?? null);
                      if (openCoach) {
                        openCoach();
                        return;
                      }
                      setSetupPlan(true);
                      setModal('plans');
                    }}
                  />
                </>
              )}
              <FoodLoggingComplete
                date={date}
                isToday={date === n.today}
                daysLogged={energy.data?.maintenance?.daysLogged ?? null}
                calibrated={energy.data?.maintenance?.source === 'calibrated'}
                gapMessage={energy.data?.maintenance?.gapMessage ?? null}
                progressPending={resourceWaiting(energy)}
              />
              {/* day-tools-section.tsx: the week's chart and the supplements share one bordered box,
                  and the supplement rows run edge to edge under hairlines. */}
              <Card padded={false}>
                <View style={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
                  <WeeklyNutrition
                    onDay={setDate}
                    calorieTarget={
                      energy.data?.date === date ? (energy.data.balance?.budgetKcal ?? null) : null
                    }
                  />
                </View>
                {date === n.today && <SupplementsSection date={date} />}
              </Card>
              <AppButton
                title={reviewName(date, n.today)}
                icon="moon"
                iconSize={theme.sizes.iconCompact}
                iconColor={theme.colors.muted}
                variant="surface"
                onPress={() => {
                  setReviewDate(date);
                  setModal('review');
                }}
              />
            </ReadyContent>
          ) : (
            <Stack testID="first-paint-placeholder">
              {[0, 1, 2].map((index) => (
                <Card key={index}>
                  <Skeleton style={{ height: index === 0 ? 200 : 100 }} />
                </Card>
              ))}
            </Stack>
          )}
        </TabPanel>
      </View>
      {logger !== null && (
        <FoodLogger
          key={date + logger}
          date={date}
          mealTypeId={logger}
          library={library}
          initialTab={loggerTab}
          onClose={() => {
            setLogger(null);
            setLoggerTab(undefined);
          }}
          onRecipes={(meal) => {
            setRecipeSelected(meal ?? null);
            setLogger(null);
            setModal('recipes');
          }}
        />
      )}
      {modal === 'recipes' && (
        <RecipesSheet
          initialSelected={recipeSelected}
          date={date}
          onClose={() => setModal(null)}
          onLog={(meal, bucket, portions) => n.store!.logMeal(meal, date, bucket, portions)}
        />
      )}
      {modal === 'settings' && <NutritionSettings onClose={() => setModal(null)} />}
      {modal === 'goals' && <NutritionTargets onClose={() => setModal(null)} />}
      {modal === 'plans' && (
        <MealPlansSheet
          initialPlan={planSeed}
          startSetup={setupPlan}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'review' && <EndOfDaySheet date={reviewDate} onClose={() => setModal(null)} />}
      {modal === 'water' && (
        <MetricLogSheet field="waterMl" initial={null} onClose={() => setModal(null)} />
      )}
      <Sheet
        visible={edit !== null}
        title={edit?.foodItem.name ?? 'Edit serving'}
        onClose={() => setEdit(null)}
      >
        {edit && (
          <>
            <NumericStepper
              label="Servings"
              value={quantity}
              min={QUANTITY_MULTIPLIER_MIN}
              max={QUANTITY_MULTIPLIER_MAX}
              step={0.5}
              onChange={(raw) => {
                setQuantity(raw);
                setQuantityError(null);
              }}
            />
            {quantityError && <Notice title="Check the amount" message={quantityError} error />}
            <Picker
              label="Meal group"
              value={bucket}
              options={n.view.mealTypes.map((mt) => ({ value: mt.id, label: mt.name }))}
              onChange={setBucket}
            />
            <MacroLine value={edit.foodItem} portion={parseDecimalInput(quantity.replace(/[.,]$/, '')) ?? 0} />
            <Stack direction="row">
              <AppButton
                title="Save"
                onPress={() => {
                  const edited = editedServings(quantity);
                  if (edited.quantity === null) return setQuantityError(edited.error);
                  void change(`log:${edit.id}`, async () => {
                    await n.store!.editLog(edit, edited.quantity, bucket);
                    setEdit(null);
                  });
                }}
              />
              <AppButton
                title="Duplicate"
                variant="secondary"
                onPress={() => {
                  const edited = editedServings(quantity);
                  if (edited.quantity === null) return setQuantityError(edited.error);
                  void change(`log:${edit.id}`, async () => {
                    await n.store!.logFoods(
                      [{ ...edit.foodItem, quantityMultiplier: edited.quantity }],
                      date,
                      bucket,
                    );
                    setEdit(null);
                  });
                }}
              />
              <AppButton
                title="Delete"
                variant="danger"
                onPress={() => {
                  void removeFood([edit]);
                  setEdit(null);
                }}
              />
            </Stack>
          </>
        )}
      </Sheet>
      <Sheet
        visible={groupEdit !== null}
        title={groupEdit?.[0].mealGroupName ?? 'Edit meal'}
        onClose={() => setGroupEdit(null)}
      >
        {groupEdit && (
          <>
            <NumericStepper
              label="Scale this meal"
              value={groupScale}
              min={QUANTITY_MULTIPLIER_MIN}
              max={QUANTITY_MULTIPLIER_MAX}
              step={0.5}
              onChange={setGroupScale}
            />
            <Picker
              label="Meal group"
              value={bucket}
              options={n.view.mealTypes.map((mt) => ({ value: mt.id, label: mt.name }))}
              onChange={setBucket}
            />
            <MacroLine value={totals(groupEdit)} portion={Number(groupScale)} />
            <AppButton
              title="Save meal portion"
              onPress={() =>
                void change(`group:${groupKey(groupEdit)}`, async () => {
                  await n.store!.editGroup(groupEdit, Number(groupScale), bucket);
                  setGroupEdit(null);
                })
              }
            />
            <AppButton
              title="Duplicate meal"
              variant="secondary"
              onPress={() =>
                void change(`group:${groupKey(groupEdit)}`, async () => {
                  await n.store!.logFoods(
                    groupEdit.map((log) => ({
                      ...log.foodItem,
                      quantityMultiplier: log.quantityMultiplier * Number(groupScale),
                    })),
                    date,
                    bucket,
                    {
                      savedMealId: groupEdit[0].savedMealId ?? undefined,
                      name: groupEdit[0].mealGroupName ?? undefined,
                    },
                  );
                  setGroupEdit(null);
                })
              }
            />
            <AppButton
              title="Delete meal"
              variant="danger"
              onPress={() => {
                void removeFood(groupEdit);
                setGroupEdit(null);
              }}
            />
          </>
        )}
      </Sheet>
      {foodActions && (
        <ActionMenu
          visible
          title={foodActions?.foodItem.name ?? 'Food actions'}
          onClose={() => setFoodActions(null)}
          actions={
            foodActions
              ? [
                  { title: 'Edit serving', icon: 'edit', run: () => openFood(foodActions) },
                  {
                    title: 'Duplicate',
                    icon: 'plus',
                    run: () =>
                      void change(`log:${foodActions.id}`, async () => {
                        await n.store!.logFoods(
                          [
                            {
                              ...foodActions.foodItem,
                              quantityMultiplier: foodActions.quantityMultiplier,
                            },
                          ],
                          foodActions.date,
                          foodActions.mealTypeId,
                        );
                        feedback('success');
                      }),
                  },
                  {
                    title: 'Delete',
                    icon: 'delete',
                    danger: true,
                    run: () => void removeFood([foodActions]),
                  },
                ]
              : []
          }
        />
      )}
      <Sheet
        visible={actionError !== null}
        title="Nutrition change"
        onClose={() => setActionError(null)}
      >
        <AppText>{actionError}</AppText>
      </Sheet>
    </PageLayout>
  );
}
/** The shell hands it identical props on most renders, so it skips them (#4708). */
export const NutritionScreen = memo(NutritionScreenImpl);
