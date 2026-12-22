import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { todayInTz } from '@trainingai/shared/date-utils';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { latestMetric } from './models';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import {
  HealthStore,
  emptyHealthState,
  overlayBody,
  overlaySleep,
  type HealthState,
} from './HealthStore';
import { healthChanged } from './health-changed';
import { useAppleSleep } from '../HealthProvider';
import { mergeAppleSleep } from '../../../integrations/apple-health/sleep-data';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';
import { deviceTimezone } from '../../../shared/device-timezone.ts';

const Context = createContext<{
  store: HealthStore | null;
  timezone: string;
  today: string;
} | null>(null);
const noSubscribe = () => () => {};
export function HealthDataProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const workouts = useWorkoutContext();
  const invalidateWorkouts = workouts.invalidate;
  const store = useMemo(
    () =>
      dataReader
        ? new HealthStore(
            storage.account(dataReader.origin, dataReader.userId),
            queueConnection(dataReader, 'health'),
            randomUUID,
            healthChanged(
              resources,
              () => dataReader.timezone ?? deviceTimezone(),
              invalidateWorkouts,
            ),
          )
        : null,
    [dataReader, storage, resources, invalidateWorkouts],
  );
  useEffect(
    () =>
      resources?.subscribeInvalidation((paths) => {
        if (paths.includes('/api/body-metadata') || paths.includes('/api/sleep-sessions')) {
          void store?.invalidateRecords();
        }
      }),
    [resources, store],
  );
  return <HealthStoreProvider store={store}>{children}</HealthStoreProvider>;
}
export function HealthStoreProvider({
  store,
  children,
}: PropsWithChildren<{ store: HealthStore | null }>) {
  const { timezone } = useWorkoutContext();
  const [today, setToday] = useState(() => todayInTz(timezone));
  useEffect(() => {
    const update = () => setToday(todayInTz(timezone));
    update();
    const timer = setInterval(update, 60_000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        update();
      }
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [timezone]);
  useEffect(() => {
    void store?.initialize().then(() => store.sync());
    const pace = pacedSync(() => void store?.sync(), 'health', () => AppState.currentState === 'active');
    const listener = onResume(() => {
      pace.resume();
      void store?.refresh();
    });
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
        // A marked body answer is read again through the backoff (#4528); a good one costs nothing.
        void store?.retryMarked();
      }
    }, 60_000);
    return () => {
      pace.remove();
      listener.remove();
      clearInterval(retry);
      store?.cancel();
    };
  }, [store]);
  const context = useMemo(() => ({ store, timezone, today }), [store, timezone, today]);
  return <Context.Provider value={context}>{children}</Context.Provider>;
}
function useClockContext() {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Health records provider is missing.');
  }
  return context;
}

/**
 * The store, the timezone and today's date, and nothing else: no store subscription and no
 * overlays, so a store publish does not re-render the caller. `today` comes from the provider's
 * context, so it still rolls over at midnight and on resume. Use it where only the date or the
 * timezone is read; anything else needs `useHealthData`.
 */
export function useHealthClock() {
  return useClockContext();
}
/**
 * One value derived from the Health store, re-rendering the caller only when that value changes.
 * `select` must return a primitive or a stable reference for an unchanged input (a field of the
 * state, or a number computed from it), the same contract as `useNutritionSelector`. The clock
 * argument carries `today`, so a selector can read the date without a second hook.
 */
export function useHealthSelector<T>(
  select: (state: HealthState, clock: { today: string; timezone: string }) => T,
): T {
  const clock = useClockContext();
  const { store } = clock;
  const get = () => select(store?.getSnapshot() ?? emptyHealthState, clock);
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, get, () =>
    select(emptyHealthState, clock),
  );
}
/**
 * The merged sleep nights `useHealthData().sleep` returns (the store's rows with the waiting
 * entries laid over them, and the Apple Health nights merged in), re-built only when one of those
 * inputs changes. For a reader that takes the nights and nothing else of the store (#4777).
 */
export function useHealthSleep() {
  const apple = useAppleSleep();
  const denied = useHealthSelector((state) => state.denied);
  const sleep = useHealthSelector((state) => state.sleep);
  const operations = useHealthSelector((state) => state.operations);
  const nights = apple.nights;
  return useMemo(
    () =>
      denied ? [] : mergeAppleSleep(overlaySleep(sleep ?? [], operations), nights),
    [denied, sleep, operations, nights],
  );
}
/** `useHealthData().body`, re-built only when the cached body, the waiting entries or the day change. */
export function useHealthBody() {
  const denied = useHealthSelector((state) => state.denied);
  const body = useHealthSelector((state) => state.body);
  const operations = useHealthSelector((state) => state.operations);
  const { today } = useClockContext();
  return useMemo(
    () => (denied ? null : overlayBody(body, operations, today)),
    [denied, body, operations, today],
  );
}
export function useHealthData() {
  const apple = useAppleSleep();
  const { store, timezone, today } = useClockContext();
  const state = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getSnapshot ?? (() => emptyHealthState),
    () => emptyHealthState,
  );
  return {
    ...state,
    store,
    timezone,
    today,
    connected: !!store,
    hasSleepRecords: state.sleep !== null || apple.ready,
    appleSleep: apple,
    body: state.denied ? null : overlayBody(state.body, state.operations, today),
    sleep: state.denied
      ? []
      : mergeAppleSleep(overlaySleep(state.sleep ?? [], state.operations), apple.nights),
    refresh: () => {
      void store?.refresh(true);
    },
  };
}

/**
 * The latest weigh-in this phone holds, in kg, or null when there is none. Workout volume prices a
 * bodyweight set by it (#4255), the same way the server does at upload.
 */
export function useLatestBodyweightKg(): number | null {
  return useHealthSelector((state, { today }) => {
    const body = state.denied ? null : overlayBody(state.body, state.operations, today);
    const kg =
      body?.latestWeightKg ?? latestMetric(body?.recent ?? [], 'weightKg')?.weightKg ?? null;
    return typeof kg === 'number' && kg > 0 ? kg : null;
  });
}
