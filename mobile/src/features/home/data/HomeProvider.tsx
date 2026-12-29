import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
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
import { homeChanged } from './home-changed';
import type { HomePreferences } from './models';
import { forgetUpdatesRow, loadUpdatesRow } from './updates-row-memory';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';
import { deviceTimezone } from '../../../shared/device-timezone.ts';

const Context = createContext<HomeStore | null>(null);
const noSubscribe = () => () => {};
export function HomeProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const { invalidate: invalidateWorkouts } = useWorkoutContext();
  const store = useMemo(() => {
    if (!dataReader) {
      forgetUpdatesRow();
      return null;
    }
    const account = storage.account(dataReader.origin, dataReader.userId);
    // #5325: what the last visit's updates row was, read for this account before Home draws.
    void loadUpdatesRow(account);
    return new HomeStore(
      account,
      queueConnection(dataReader, 'home'),
      randomUUID,
      homeChanged(resources, invalidateWorkouts),
    );
  }, [dataReader, storage, resources, invalidateWorkouts]);
  return <HomeStoreProvider store={store}>{children}</HomeStoreProvider>;
}
export function HomeStoreProvider({
  store,
  children,
}: PropsWithChildren<{ store: HomeStore | null }>) {
  const { today } = useHealthClock();
  // Once per store and day, here, not in every `useHome()` caller: twenty readers asked twenty times.
  useEffect(() => {
    void store?.refresh('preferences', today);
    void store?.refresh('mood', today);
  }, [store, today]);
  // #5325: the saved copy, dismissals included, is read before Home's first frame. A layout effect
  // here queues ahead of the one the start-up gate waits for, which belongs to a provider above.
  useLayoutEffect(() => {
    void store?.initialize();
  }, [store]);
  useEffect(() => {
    void store?.initialize().then(() => store.sync());
    const pace = pacedSync(() => void store?.sync(), 'home', () => AppState.currentState === 'active');
    const listener = onResume(() => {
      pace.resume();
      const day = todayInTz(
        store?.connection.timezone ?? deviceTimezone(),
      );
      void store?.refresh('preferences', day);
      void store?.refresh('mood', day);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
      }
    }, 60_000);
    return () => {
      pace.remove();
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
function plain(value: object) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
/** Field by field for plain objects and arrays; anything else (a Map, a Set, a Date) by identity. */
function shallowEqual(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (!Array.isArray(a) && !(plain(a) && plain(b))) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => Object.is(x[key], y[key]));
}
/**
 * The store's state, narrowed: a component re-renders only when what `select` returns changes
 * (compared field by field), so a loading publish does not reach one that shows only preferences.
 * Only the built view is cached; `select` runs on every read, so a selector that changes with a
 * prop returns its new value even when the store has not published. A selector must return a
 * stable value or a plain object or array: a fresh Map or Set each call never compares equal.
 */
function useHomeSelected<T>(select: (home: HomeView) => T): T {
  const store = useContext(Context);
  const { today } = useHealthClock();
  const view = useRef<{ state: HomeState; store: unknown; today: string; home: HomeView } | null>(
    null,
  );
  const previous = useRef<{ result: T } | null>(null);
  const read = () => {
    const state = store?.getSnapshot() ?? emptyHome;
    let built = view.current;
    if (!built || built.state !== state || built.store !== store || built.today !== today) {
      built = { state, store, today, home: homeView(state, store ?? null, today) };
      view.current = built;
    }
    const result = select(built.home);
    const kept = previous.current && shallowEqual(previous.current.result, result)
      ? previous.current.result
      : result;
    previous.current = { result: kept };
    return kept;
  };
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, read, read);
}
const wholeHome = (home: HomeView) => home;
export function useHome(): HomeView;
export function useHome<T>(select: (home: HomeView) => T): T;
export function useHome<T>(select?: (home: HomeView) => T) {
  const home = useHomeSelected(select ?? (wholeHome as unknown as (home: HomeView) => T));
  return home;
}
/** Home's saved state, kept current; the provider refreshes it once per store and day. */
export function useHomeState() {
  return useHomeSelected(wholeHome);
}
