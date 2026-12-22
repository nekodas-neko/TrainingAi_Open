import { deadLettered } from '../../../core/sync/set-aside';
import { todayInTz } from '@trainingai/shared/date-utils';
import { randomUUID } from 'expo-crypto';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { z } from 'zod';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useHomeState } from '../../home/data/HomeProvider';
import { foodRegionChoice, foodRegionPatch } from './account-preferences';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { nutritionChangeRelay } from './nutrition-changes';
import {
  NutritionStore,
  emptyNutrition,
  sortedMealTypesOf,
  type NutritionData,
  type NutritionState,
} from './NutritionStore';
import { nutritionBusy } from './nutrition-status';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';
import { reloadDayOnReconnect } from './reconnect';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
const Context = createContext<{
  store: NutritionStore | null;
  today: string;
  region: string;
  setRegion: (region: string) => void;
  timezone: string;
} | null>(null);
const noop = () => () => {};
export function NutritionProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const timezone = dataReader?.timezone ?? deviceTimezone();
  const [today, setToday] = useState(() => todayInTz(timezone));
  const relay = useMemo(() => nutritionChangeRelay(resources), [resources]);
  const store = useMemo(
    () =>
      dataReader
        ? new NutritionStore(
            storage.account(dataReader.origin, dataReader.userId),
            queueConnection(dataReader, 'nutrition'),
            randomUUID,
            relay.notify,
          )
        : null,
    [dataReader, storage, relay],
  );
  // The last change always fires: the app going to the background, or the account closing, runs a
  // pending one now instead of waiting out the delay.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        relay.flush();
        // A food just logged reaches the widget and the reminders before the app is paused (#4818).
        store?.announceNow();
      }
    });
    return () => {
      listener.remove();
      relay.flush();
    };
  }, [relay, store]);
  useEffect(() => {
    const update = () => setToday(todayInTz(timezone));
    update();
    const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [timezone]);
  return (
    <NutritionStoreProvider store={store} today={today} timezone={timezone}>
      {children}
    </NutritionStoreProvider>
  );
}
export function NutritionStoreProvider({
  store,
  today,
  timezone,
  children,
}: PropsWithChildren<{ store: NutritionStore | null; today: string; timezone: string }>) {
  useEffect(() => {
    void store?.initialize().then(() => store.sync());
    const pace = pacedSync(() => void store?.sync(), 'nutrition', () => AppState.currentState === 'active');
    const subscription = onResume(pace.resume);
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
      }
    }, 60000);
    return () => {
      pace.remove();
      subscription.remove();
      clearInterval(timer);
      store?.cancel();
    };
  }, [store]);
  useEffect(() => {
    const listener = reloadDayOnReconnect(store, today);
    return () => listener.remove();
  }, [store, today]);
  const { value: preferences, setValue: setPreferences } = useWorkoutDraft(
    'nutrition-preferences',
    z.object({ region: z.string().max(10) }),
    { region: 'AU' },
  );
  // The region follows the account (#3964); the local draft is the fallback until it has one.
  const home = useHomeState();
  const region = foodRegionChoice(home.preferences.foodRegion, preferences.region);
  const homeStore = home.store;
  const context = useMemo(
    () => ({
      store,
      today,
      timezone,
      region,
      setRegion: (next: string) => {
        setPreferences({ region: next });
        // Queued like any Home preference, so it saves offline and goes up on reconnect.
        void homeStore?.savePreferences(foodRegionPatch(next)).catch(() => undefined);
      },
    }),
    [store, today, timezone, region, setPreferences, homeStore],
  );
  return <Context.Provider value={context}>{children}</Context.Provider>;
}
/**
 * #4341. The store alone, with no subscription: a caller that only calls store methods (the Coach
 * provider) is not re-rendered by every nutrition publish.
 */
export function useNutritionStore() {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Nutrition provider missing.');
  }
  return context.store;
}
/**
 * #4341. Subscribes to one slice of the store: the component re-renders only when `select`'s
 * result changes by identity, so `select` must return a stable reference for an unchanged input
 * (a field of the state, or `store.view(date)`, which is memoised).
 */
/** Changes still on their way up; dead-lettered ones are listed in Sync health instead. */
export function waitingChanges(state: Pick<NutritionState, 'operations' | 'http'>) {
  return (
    state.operations.filter((op) => !deadLettered(op)).length +
    state.http.filter((op) => !deadLettered(op)).length
  );
}
export function useNutritionSelector<T>(select: (state: NutritionState, store: NutritionStore | null) => T): T {
  const store = useNutritionStore();
  const get = () => select(store?.getSnapshot() ?? emptyNutrition, store);
  return useSyncExternalStore(store?.subscribe ?? noop, get, () => select(emptyNutrition, store));
}
/**
 * A list read from the store, kept as the same array while its items are the same objects: a view
 * rebuilt for an unrelated change returns a new array of the same foods, and does not render the
 * reader (#4791).
 */
export function useNutritionList<T>(select: (state: NutritionState, store: NutritionStore | null) => readonly T[]) {
  const store = useNutritionStore();
  const last = useRef<readonly T[] | null>(null);
  const get = () => {
    const next = select(store?.getSnapshot() ?? emptyNutrition, store);
    const prev = last.current;
    if (prev && prev.length === next.length && prev.every((item, i) => Object.is(item, next[i]))) {
      return prev;
    }
    last.current = next;
    return next;
  };
  return useSyncExternalStore(store?.subscribe ?? noop, get, () => select(emptyNutrition, store));
}
/** Just the ordered meal types, for the platform provider's reminder check. */
export function useMealTypes() {
  return useNutritionSelector(sortedMealTypesOf);
}
const emptyView = {
  planLinks: {} as Record<string, string>,
  mealTypes: [],
  mealStatuses: {} as Record<
    string,
    import('@trainingai/shared/nutrition/meal-logging-status').MealLoggingStatus
  >,
  loggingComplete: false,
  foods: [],
  retiredFoodIds: [] as string[],
  meals: [],
  supplements: [],
  targets: {},
  logs: [],
  checkin: null,
  answers: [],
  totals: null,
};
/**
 * `useNutrition(date).view` alone: the store's memoised view of one day, so the caller re-renders
 * only when that day's view is rebuilt, not on every nutrition publish (#4777).
 */
export function useNutritionView(date?: string) {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Nutrition provider missing.');
  }
  const { store } = context;
  const day = date ?? context.today;
  const get = () => store?.view(day) ?? emptyView;
  return useSyncExternalStore(store?.subscribe ?? noop, get, () => emptyView);
}
/**
 * The store handle, the local "today" and the timezone, with no subscription: a component that
 * only calls store methods or formats a time is not rendered by a publish.
 */
export function useNutritionBase() {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Nutrition provider missing.');
  }
  return { store: context.store, today: context.today, timezone: context.timezone };
}
/** Whether records are loading or syncing, for the status icon. Renders only when that flips. */
export function useNutritionBusy() {
  return useNutritionSelector(nutritionBusy);
}
/** Whether a food log for `date` is still waiting to upload. Renders only when that flips. */
export function useFoodLogPending(date: string) {
  return useNutritionSelector((state) =>
    state.operations.some((op) => op.date === date && op.domain === 'food_logs'),
  );
}
/** The food-search region, without the store snapshot (a publish does not render the reader). */
export function useNutritionRegion() {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Nutrition provider missing.');
  }
  return context.region;
}
export function useNutrition(date?: string) {
  const context = useContext(Context);
  if (!context) {
    throw new Error('Nutrition provider missing.');
  }
  // #4791. The data channel: a publish that changes only `syncing` or `loading` does not render
  // the caller. Status is read with `useNutritionSelector` (or `useNutritionBusy`) where it shows.
  const state: NutritionData = useSyncExternalStore(
    context.store?.subscribeData ?? noop,
    context.store?.getDataSnapshot ?? (() => emptyNutrition),
    () => emptyNutrition,
  );
  const day = date ?? context.today;
  const refresh = useCallback(
    async (manual = false) => {
      await context.store?.refreshAll(day, manual);
    },
    [context.store, day],
  );
  return {
    ...state,
    ...context,
    // Changes still on their way up: one set aside (#3638) is listed in Sync health instead.
    waiting: waitingChanges(state),
    date: day,
    connected: !!context.store,
    view: context.store?.view(day) ?? emptyView,
    refresh,
  };
}
