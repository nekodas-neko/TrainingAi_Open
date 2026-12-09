import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { todayInTz } from '@trainingai/shared/date-utils';
import { useAccountContext } from '../../account/AccountProvider';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { HomeStore, emptyHome, type HomeState } from './HomeStore';
import { homeWritePaths, type HomePreferences } from './models';
import { onResume } from '../../../core/sync/resume';
import { deviceTimezone } from '../../../shared/device-timezone.ts';

const Context = createContext<HomeStore | null>(null);
const noSubscribe = () => () => {};
export function HomeProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const { invalidate: invalidateWorkouts } = useWorkoutContext();
  const store = useMemo(
    () =>
      dataReader
        ? new HomeStore(
            storage.account(dataReader.origin, dataReader.userId),
            dataReader,
            randomUUID,
            (kind) => {
              resources?.invalidate(homeWritePaths(kind));
              if (kind === 'preferences') return;
              invalidateWorkouts();
              void resources?.refreshVisible();
            },
          )
        : null,
    [dataReader, storage, resources, invalidateWorkouts],
  );
  return <HomeStoreProvider store={store}>{children}</HomeStoreProvider>;
}
export function HomeStoreProvider({
  store,
  children,
}: PropsWithChildren<{ store: HomeStore | null }>) {
  useEffect(() => {
    void store?.initialize().then(() => store.sync());
    const listener = onResume(() => {
      void store?.sync();
      const day = todayInTz(
        store?.connection.timezone ?? deviceTimezone(),
      );
      void store?.refresh('preferences', day);
      void store?.refresh('mood', day);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        void store?.sync();
      }
    }, 60_000);
    return () => {
      listener.remove();
      clearInterval(timer);
      store?.cancel();
    };
  }, [store]);
  return <Context.Provider value={store}>{children}</Context.Provider>;
}
const noPreferences: HomePreferences = {};
function homeView(state: HomeState, store: HomeStore | null, today: string) {
  return {
    ...state,
    store,
    mood: state.denied ? undefined : state.moods[today],
    preferences: state.denied ? noPreferences : state.preferences,
  };
}
export type HomeView = ReturnType<typeof homeView>;
function shallowEqual(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => Object.is(x[key], y[key]));
}
/**
 * The store's state, narrowed: a component re-renders only when what `select` returns changes
 * (compared field by field), so a loading publish does not reach one that shows only preferences.
 */
function useHomeSelected<T>(select: (home: HomeView) => T): T {
  const store = useContext(Context);
  const { today } = useHealthClock();
  const latest = useRef(select);
  latest.current = select;
  const cache = useRef<{ state: HomeState; store: unknown; today: string; result: T } | null>(
    null,
  );
  const read = () => {
    const state = store?.getSnapshot() ?? emptyHome;
    const hit = cache.current;
    if (hit && hit.state === state && hit.store === store && hit.today === today) return hit.result;
    const result = latest.current(homeView(state, store ?? null, today));
    const kept = hit && shallowEqual(hit.result, result) ? hit.result : result;
    cache.current = { state, store, today, result: kept };
    return kept;
  };
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, read, read);
}
const wholeHome = (home: HomeView) => home;
export function useHome(): HomeView;
export function useHome<T>(select: (home: HomeView) => T): T;
export function useHome<T>(select?: (home: HomeView) => T) {
  const home = useHomeSelected(select ?? (wholeHome as unknown as (home: HomeView) => T));
  const store = useContext(Context);
  const { today } = useHealthClock();
  useEffect(() => {
    void store?.refresh('preferences', today);
    void store?.refresh('mood', today);
  }, [store, today]);
  return home;
}
/** Home's saved state, kept current; unlike useHome it refreshes nothing. */
export function useHomeState() {
  return useHomeSelected(wholeHome);
}
