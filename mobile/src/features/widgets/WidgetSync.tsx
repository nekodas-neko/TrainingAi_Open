import { memo, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { DEFAULT_WATER_GOAL_ML } from '@trainingai/shared/nutrition/goal-recommendation';
import { homeWidgets } from '../../integrations/widgets/platform';
import { useHealthBody, useHealthClock, useHealthSleep } from '../health/data/HealthDataProvider';
import { batterySpec, energySpec, goalsSpec, readinessSpec } from '../health/data/models';
import { useHomeState } from '../home/data/HomeProvider';
import { programCalendar } from '../home/data/models';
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
import { buildWidgetSnapshot, type WidgetInputs } from './build-snapshot';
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
  const inputs = useWidgetInputs(userId);
  useWidgetWaterDrain(userId);
  const latest = useRef<WidgetInputs | null>(null);
  const written = useRef<string | null>(null);
  latest.current = inputs;

  // Sign-out blocks writes until an account's sync is mounted again (#3279).
  useEffect(() => homeWidgets?.resume(), []);

  // The snapshot is built when the timer fires, from the newest inputs, not on each render.
  useEffect(() => {
    const timer = setTimeout(() => write(latest.current, written), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [inputs]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') write(latest.current, written);
    });
    return () => subscription.remove();
  }, []);
  return null;
});

function write(inputs: WidgetInputs | null, written: { current: string | null }) {
  if (!homeWidgets || !inputs) return;
  const next = buildWidgetSnapshot(inputs);
  if (!next || next.identity === written.current) return;
  try {
    homeWidgets.writeSnapshot(next.json);
    written.current = next.identity;
  } catch {
    // The widget keeps the last snapshot, which carries its own date; the next change retries.
  }
}

const noView = emptyNutritionView();

/**
 * What the snapshot is made from, as one object that is new only when one of those inputs changes.
 * Nothing here builds the snapshot: that happens in the debounced write (build-snapshot.ts).
 */
function useWidgetInputs(userId: string): WidgetInputs {
  // The clock, the merged nights and the body alone, so a store publish of anything else leaves this
  // component alone (#4952); the old whole-store hook rebuilt all of them on every render.
  const { today } = useHealthClock();
  const sleep = useHealthSleep();
  const body = useHealthBody();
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
  const recordedIntake = recordedIntakeOf({ view, operations: nutritionOperations }, today, energyData?.balance).intake;
  // The view is rebuilt on every read; the store's data and pending writes are what it comes from,
  // so the inputs take the intake as it stood when one of those, the energy balance or the day
  // last changed.
  const intake = useKeyedValue(
    { totals: view.totals, targets: view.targets, recordedIntake },
    [nutritionData, nutritionOperations, energyData, today],
  );
  const waterMl = body?.today?.waterMl ?? null;
  const goalMl = goals.data?.waterGoalMl ?? DEFAULT_WATER_GOAL_ML;
  // #5150: the widget only matches these against program sessions, so empty-only names are left out.
  const trainedDays = [streak.data, lastCalendar.data, calendar.data].map(programCalendar);
  const moodFailed = !!home.errors[`mood:${today}`];
  const restChoice = home.restDays[today];
  return useMemo(
    () => ({
      userId,
      today,
      timezone: workout.timezone,
      readiness: readinessData,
      nights: sleep,
      battery: batteryData,
      catalog: workout.catalog,
      catalogLoading: workout.status === 'loading',
      trainedDays,
      journalWorkouts,
      restChoice,
      mood: home.mood,
      moodFailed,
      energyInputs: {
        totals: intake.totals,
        recordedIntake: intake.recordedIntake,
        targets: intake.targets,
        energy: energyData,
        withheld: macrosWithheld,
      },
      waterMl,
      goalMl,
      collections,
    }),
    // `trainedDays` is rebuilt each render; the three answers it holds are the dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, today, workout.timezone, readinessData, sleep, batteryData, workout.catalog, workout.status, streak.data, lastCalendar.data, calendar.data, journalWorkouts, restChoice, home.mood, moodFailed, intake, energyData, macrosWithheld, waterMl, goalMl, collections],
  );
}
