import { memo, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { DEFAULT_WATER_GOAL_ML } from '@trainingai/shared/nutrition/goal-recommendation';
import { homeWidgets } from '../../integrations/widgets/platform';
import { useHealthData } from '../health/data/HealthDataProvider';
import { batterySpec, energySpec, goalsSpec, readinessSpec } from '../health/data/models';
import { useHomeState } from '../home/data/HomeProvider';
import { trainingDays } from '../home/data/models';
import { homeRecommendationModel } from '../home/data/recommendation-model';
import { homeScoreChips } from '../home/data/score-chips';
import { widgetEnergyModels } from './energy-hold';
import { useHeldAnswer, useHeldEnergy } from './use-held-energy';
import { useKeyedValue } from './keyed-value';
import { trainingDaySpecs } from '../home/data/training-days';
import { useNutritionSelector } from '../nutrition/data/NutritionProvider';
import { emptyNutritionView } from '../nutrition/data/NutritionStore';
import { recordedIntakeOf } from '../nutrition/data/recorded-intake';
import { usePassiveResource } from '../workouts/data/WorkoutDataProvider';
import { useJournalSelector } from '../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../workouts/logging/journal-selectors';
import { useWorkoutContext } from '../workouts/WorkoutProvider';
import { collectionSpec } from '../collection/data/models';
import { useAccountContext } from '../account/AccountProvider';
import { hasContent, snapshotIdentity, widgetSnapshot } from './snapshot';
import { useWidgetWaterDrain } from './useWidgetWaterDrain';

const DEBOUNCE_MS = 1_000;

/**
 * Keeps the home-screen widget snapshot current (#3268). Passive: it reads only what the app's
 * stores and caches already hold, through the same models Home renders from, and never loads or
 * refreshes anything, so it adds no request at app start. A value not loaded yet stays null, and
 * hasContent() keeps the last snapshot until there is something to draw. It writes about a second
 * after the numbers settle, only when they changed, and at once when the app goes to the
 * background. It also records the +250 ml taps made on the home screen (useWidgetWaterDrain).
 * Renders nothing; mounted only where the native module exists.
 */
export function WidgetSync() {
  const userId = useAccountContext().dataReader?.userId ?? null;
  // Nothing is written while signed out (sign-out clears the snapshot, #3279), and a new account
  // remounts it, so its first snapshot is written even if the numbers happen to match.
  return userId ? <AccountWidgetSync key={userId} userId={userId} /> : null;
}

const AccountWidgetSync = memo(function AccountWidgetSync({ userId }: { userId: string }) {
  const snapshot = useWidgetSnapshot(userId);
  useWidgetWaterDrain(userId);
  const latest = useRef<{ json: string; identity: string } | null>(null);
  const written = useRef<string | null>(null);
  latest.current = snapshot;

  // Sign-out blocks writes until an account's sync is mounted again (#3279).
  useEffect(() => homeWidgets?.resume(), []);

  useEffect(() => {
    if (!snapshot || snapshot.identity === written.current) return;
    const timer = setTimeout(() => write(latest.current, written), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [snapshot]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') write(latest.current, written);
    });
    return () => subscription.remove();
  }, []);
  return null;
});

function write(
  next: { json: string; identity: string } | null,
  written: { current: string | null },
) {
  if (!homeWidgets || !next || next.identity === written.current) return;
  try {
    homeWidgets.writeSnapshot(next.json);
    written.current = next.identity;
  } catch {
    // The widget keeps the last snapshot, which carries its own date; the next change retries.
  }
}

const noView = emptyNutritionView();

/** The snapshot as JSON and its identity; a new object only when a model's output changes. */
function useWidgetSnapshot(userId: string) {
  const health = useHealthData();
  const today = health.today;
  const home = useHomeState();
  const workout = useWorkoutContext();
  const journalWorkouts = useJournalSelector(selectWorkouts);
  // #4341: only what the snapshot reads, each a stable reference until the store changes it, so a
  // sync tick or a loading flag does not re-render the widget root.
  const view = useNutritionSelector((_, store) => store?.view(today) ?? noView);
  const nutritionData = useNutritionSelector((state) => state.data);
  const nutritionOperations = useNutritionSelector((state) => state.operations);
  const specs = trainingDaySpecs(today);
  const calendar = usePassiveResource(specs.calendar);
  const lastCalendar = usePassiveResource(specs.lastCalendar);
  const streak = usePassiveResource(specs.streak);
  const readinessState = usePassiveResource(readinessSpec(today));
  const batteryState = usePassiveResource(batterySpec(today));
  // #4580: a marked readiness or battery answer carries lower figures; the widget keeps the last good
  // one for up to half an hour, as for energy. With none held it is fed the marked answer, as before
  // the hold: given nothing, the native widget would drop all four scores.
  const readinessData = useHeldAnswer(readinessState.data, readinessState.goodAt ?? null, today);
  const batteryData = useHeldAnswer(batteryState.data, batteryState.goodAt ?? null, today);
  const goals = usePassiveResource(goalsSpec);
  const energyState = usePassiveResource(energySpec(today));
  // The collection is read as it stands (Home's card and the collection screen load it); never fetched here.
  const collections = usePassiveResource(collectionSpec).data?.v2.collections ?? null;
  // #4547: a marked energy answer carries a lower budget; the widget keeps the last good figures instead,
  // for at most half an hour from when the server gave them. A timer re-checks the expiry as time passes.
  const { energy: energyData, withheld: macrosWithheld } = useHeldEnergy(energyState.data, energyState.goodAt ?? null, today);

  // useHealthData merges the nights afresh on every render, so the chips are keyed on the two
  // nights they can read (nightsKey) rather than on the array.
  const nights = health.sleep.filter((row) => row.date === today || row.date === shiftDateStr(today, -1));
  const nightsKey = JSON.stringify(nights.map((row) => [row.date, row.durationHours, row.provisional]));
  const keyedNights = useKeyedValue(nights, [nightsKey]);
  const scores = useMemo(
    () => (readinessData ? homeScoreChips(readinessData, keyedNights, today) : null),
    [readinessData, keyedNights, today],
  );
  const recommendation = useMemo(
    () =>
      homeRecommendationModel({
        catalog: workout.catalog,
        catalogLoading: workout.status === 'loading',
        trained:
          trainingDays(
            [streak.data?.trainedDays, lastCalendar.data?.trainedDays, calendar.data?.trainedDays],
            journalWorkouts,
          )[today] ?? [],
        active: journalWorkouts.find((value) => value.status === 'active'),
        restChoice: home.restDays[today],
        mood: home.mood,
        moodFailed: !!home.errors[`mood:${today}`],
        today,
      }),
    [
      workout.catalog,
      workout.status,
      streak.data,
      lastCalendar.data,
      calendar.data,
      journalWorkouts,
      home.restDays,
      home.mood,
      home.errors,
      today,
    ],
  );
  const recordedIntake = recordedIntakeOf({ view, operations: nutritionOperations }, today, energyData?.balance).intake;
  // The view is rebuilt on every read; the store's data and pending writes are what it comes from,
  // so the memos below take the intake inputs as they stood when one of those, the energy balance
  // or the day last changed.
  const intake = useKeyedValue(
    { totals: view.totals, targets: view.targets, recordedIntake },
    [nutritionData, nutritionOperations, energyData, today],
  );
  // "kcal left" is Home's nutrition card: the energy balance's budget alone, never the calorie
  // target (budgetEnergyModel). The macro targets are the Nutrition screen's own.
  const { budget, energy } = useMemo(
    () =>
      widgetEnergyModels({
        totals: intake.totals,
        recordedIntake: intake.recordedIntake,
        targets: intake.targets,
        energy: energyData,
        withheld: macrosWithheld,
      }),
    [intake, energyData, macrosWithheld],
  );
  const waterMl = health.body?.today?.waterMl ?? null;
  const goalMl = goals.data?.waterGoalMl ?? DEFAULT_WATER_GOAL_ML;
  const candidate = useMemo(() => {
    const built = widgetSnapshot({
      user: userId,
      date: today,
      now: new Date(),
      timezone: workout.timezone,
      scores,
      battery: batteryData,
      recommendation,
      energy,
      budget,
      water: { ml: waterMl, goalMl },
      collections,
    });
    return hasContent(built) ? { built, identity: snapshotIdentity(built) } : null;
  }, [userId, today, workout.timezone, scores, batteryData, recommendation, energy, budget, waterMl, goalMl, collections]);
  // Keyed on the identity string alone: the same numbers keep the same object, so the write
  // effect does not re-run when only the time would change.
  const stable = useKeyedValue(candidate, [candidate?.identity]);
  return useMemo(
    () => (stable ? { json: JSON.stringify(stable.built), identity: stable.identity } : null),
    [stable],
  );
}
