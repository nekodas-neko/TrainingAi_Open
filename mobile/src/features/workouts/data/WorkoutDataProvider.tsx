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
import { useAccountContext } from '../../account/AccountProvider';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useWorkoutContext } from '../WorkoutProvider';
import type { TrainingState } from './TrainingStore';
import {
  WorkoutResources,
  emptyResource,
  resourceKey,
  type ResourceSpec,
} from './WorkoutResources';
import { onResume, useConnectivityProbe } from '../../../core/sync/resume';
import { pacedSync } from '../../../core/sync/UploadPacer';

const Context = createContext<WorkoutResources | null>(null);
const noSubscribe = () => () => {};
export function WorkoutDataProvider({ children }: PropsWithChildren) {
  const account = useAccountContext();
  const storage = useLocalStorage();
  const workouts = useWorkoutContext();
  const connection = account.dataReader;
  const resources = useMemo(
    () =>
      connection
        ? new WorkoutResources(
            storage.account(connection.origin, connection.userId),
            connection,
            Date.now,
            randomUUID,
            workouts.invalidate,
          )
        : null,
    [storage, connection, workouts.invalidate],
  );
  useConnectivityProbe(connection);
  return <WorkoutResourcesProvider resources={resources}>{children}</WorkoutResourcesProvider>;
}
export function WorkoutResourcesProvider({
  resources,
  children,
}: PropsWithChildren<{ resources: WorkoutResources | null }>) {
  useEffect(() => {
    void resources?.changes.initialize().catch(() => {});
    const pace = pacedSync(() => void resources?.changes.sync(), 'training', () => AppState.currentState === 'active');
    const listener = onResume(() => {
      pace.resume();
      void resources?.refreshVisible();
    });
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
        void resources?.retryFailed();
      }
    }, 60_000);
    // A saved view waits up to a short window to be written; the app going to the background sends it.
    const backgrounded = AppState.addEventListener('change', (state) => {
      if (state !== 'active') resources?.flushWrites();
    });
    return () => {
      pace.remove();
      backgrounded.remove();
      listener.remove();
      clearInterval(retry);
      resources?.cancel();
    };
  }, [resources]);
  return <Context.Provider value={resources}>{children}</Context.Provider>;
}
export function useWorkoutResources() {
  return useContext(Context);
}
const emptyTraining = { ready: false, syncing: false, error: null, operations: [] };
export function useTrainingSync() {
  const resources = useWorkoutResources();
  const state = useSyncExternalStore<
    Pick<TrainingState, 'ready' | 'syncing' | 'error' | 'operations' | 'setAside'>
  >(
    resources?.changes.subscribe ?? noSubscribe,
    resources?.changes.getSnapshot ?? (() => emptyTraining),
    () => emptyTraining,
  );
  return { ...state, store: resources?.changes ?? null };
}
/** What is already loaded for `spec`, kept current; it never loads or requests anything itself. */
export function usePassiveResource<T>(spec: ResourceSpec<T>) {
  const resources = useWorkoutResources();
  const key = resourceKey(spec);
  const specRef = useRef(spec);
  specRef.current = spec;
  // A passive reader still shows the view, so it counts as one for `refreshVisible` (#4427).
  useEffect(() => resources?.watch(specRef.current), [resources, key]);
  return useSyncExternalStore(
    resources?.subscribe ?? noSubscribe,
    () => resources?.state(spec) ?? emptyResource<T>(),
    () => emptyResource<T>(),
  );
}
export function useWorkoutResource<T>(spec: ResourceSpec<T>, enabled = true) {
  const resources = useWorkoutResources();
  const key = resourceKey(spec);
  const state = usePassiveResource(spec);
  // `spec` is rebuilt every render; its key names it, so the load fires on the key and reads the latest spec.
  const specRef = useRef(spec);
  specRef.current = spec;
  useEffect(() => (enabled ? resources?.claim(specRef.current) : undefined), [resources, key, enabled]);
  useEffect(() => {
    void resources?.load(specRef.current, false, !enabled);
  }, [resources, key, enabled]);
  return {
    ...state,
    connected: !!resources,
    refresh: () => {
      void resources?.load(spec, true);
    },
    resources,
  };
}
