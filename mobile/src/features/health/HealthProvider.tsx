import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { useHealthReadings } from './useHealthReadings';
import { useAppleSleepReadings, emptyAppleSleep } from './useAppleSleepReadings';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { useAccountContext } from '../account/AccountProvider';
import { useWorkoutContext } from '../workouts/WorkoutProvider';
import { useDeviceHealthImport } from './useDeviceHealthImport';
import { emptyAppleImport } from './data/AppleHealthImportStore';

const Context = createContext<ReturnType<typeof useHealthReadings> | null>(null);
const SleepContext = createContext<ReturnType<typeof useAppleSleepReadings> | null>(null);
const ImportContext = createContext<ReturnType<typeof useDeviceHealthImport> | null>(null);
// The import store alone: it does not change on an import tick, so a reader of one field can
// subscribe to it without re-rendering for the rest (#4708).
const ImportStoreContext = createContext<ReturnType<typeof useDeviceHealthImport>['store']>(null);
const noSubscribe = () => () => {};
export function HealthProvider({ children }: PropsWithChildren) {
  const storage = useLocalStorage();
  const { dataReader } = useAccountContext();
  const { timezone } = useWorkoutContext();
  const value = useHealthReadings(timezone);
  const scope = useMemo(
    () =>
      dataReader ? storage.account(dataReader.origin, dataReader.userId) : storage.device(),
    [storage, dataReader],
  );
  const sleep = useAppleSleepReadings(scope, timezone);
  const imported = useDeviceHealthImport();
  const { connect: connectReadings, snapshot, busy, error, clear, loadSample } = value;
  const refreshSleep = sleep.refresh;
  const importStore = imported.store;
  const refreshImport = imported.refresh;
  const connect = useCallback<typeof connectReadings>(
    async (afterRead) => {
      const readings = await connectReadings(afterRead);
      await refreshSleep(true);
      if (readings) {
        await importStore?.setEnabled(true).catch(() => {});
        await refreshImport();
      }
      return readings;
    },
    [connectReadings, refreshSleep, importStore, refreshImport],
  );
  // #4341: the readings context changes only with the readings, never with an import tick (which
  // re-renders this component, because it holds the import hook, but not the context's consumers).
  const readings = useMemo(
    () => ({ snapshot, busy, error, clear, loadSample, connect }),
    [snapshot, busy, error, clear, loadSample, connect],
  );
  return (
    <ImportContext.Provider value={imported}>
      <ImportStoreContext.Provider value={importStore}>
        <SleepContext.Provider value={sleep}>
          <Context.Provider value={readings}>{children}</Context.Provider>
        </SleepContext.Provider>
      </ImportStoreContext.Provider>
    </ImportContext.Provider>
  );
}
export function useAppleImport() {
  return (
    useContext(ImportContext) ?? { ...emptyAppleImport, store: null, refresh: async () => {} }
  );
}
/**
 * One value from the import state, re-rendering the caller only when that value changes. `select`
 * must return a primitive or a stable reference (a field of the state).
 */
export function useAppleImportSelector<T>(select: (state: typeof emptyAppleImport) => T): T {
  const store = useContext(ImportStoreContext);
  const read = () => select((store?.getSnapshot() as typeof emptyAppleImport) ?? emptyAppleImport);
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, read, () =>
    select(emptyAppleImport),
  );
}
export function useAppleSleep() {
  return useContext(SleepContext) ?? { ...emptyAppleSleep, refresh: async () => {} };
}
export function useHealthContext() {
  const value = useContext(Context);
  if (!value) {
    throw new Error('HealthProvider is required.');
  }
  return value;
}
