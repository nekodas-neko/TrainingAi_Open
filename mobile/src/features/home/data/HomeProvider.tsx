import {
  createContext,
  useContext,
  useEffect,
  useMemo,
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
import { HomeStore, emptyHome } from './HomeStore';
import { homeWritePaths } from './models';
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
export function useHome() {
  const home = useHomeState();
  const { store } = home;
  const { today } = useHealthClock();
  useEffect(() => {
    void store?.refresh('preferences', today);
    void store?.refresh('mood', today);
  }, [store, today]);
  return home;
}
/** Home's saved state, kept current; unlike useHome it refreshes nothing. */
export function useHomeState() {
  const store = useContext(Context);
  const { today } = useHealthClock();
  const state = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getSnapshot ?? (() => emptyHome),
    () => emptyHome,
  );
  return {
    ...state,
    store,
    mood: state.denied ? undefined : state.moods[today],
    preferences: state.denied ? {} : state.preferences,
  };
}
