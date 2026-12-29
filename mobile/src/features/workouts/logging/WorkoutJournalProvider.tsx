import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useCallback,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutContext } from '../WorkoutProvider';
import { WorkoutJournalStore, type JournalState } from './WorkoutJournalStore';
import { healthReadPaths } from '../../../core/sync/health-invalidation';
import { emptyJournal } from './workout';
import { weightUnitsByName, weightUnitForName } from './preferences';
import { useWorkoutResources } from '../data/WorkoutDataProvider';
import { sessionPreparationSpec } from '../data/models';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';

const empty: JournalState = {
  data: emptyJournal({ origin: '', userId: '' }),
  ready: false,
  busy: false,
  syncing: false,
  saveStatus: 'saved',
  message: null,
  savedFallbackFor: null,
  kept: [],
};
const emptySnapshot = () => empty;
const emptySubscribe = () => () => {};
const Context = createContext<
  (JournalState & { controller: WorkoutJournalStore | null }) | null
>(null);
// The controller alone: it never changes while the account stays, so reading it re-renders nothing.
const ControllerContext = createContext<WorkoutJournalStore | null>(null);

export function WorkoutJournalProvider({ children }: PropsWithChildren) {
  const account = useAccountContext();
  const storage = useLocalStorage();
  const workouts = useWorkoutContext();
  const invalidateWorkouts = workouts.invalidate;
  const resources = useWorkoutResources();
  const uploaded = useCallback(() => {
    invalidateWorkouts();
    resources?.invalidate([
      '/api/workout-data',
      '/api/ai-periodization',
      '/api/next-session',
      // The last workout of a block is what makes Home offer the next one (#5196).
      '/api/program-week',
      '/api/day-log',
      '/api/workout-sessions/day',
      '/api/calendar-data',
      '/api/streak-data',
      '/api/exercise-history',
      '/api/strength-trend',
      '/api/personal-records',
      '/api/weekly-stats',
      '/api/training-stress',
      ...healthReadPaths,
    ]);
    void resources?.refreshVisible();
  }, [invalidateWorkouts, resources]);
  const connection = account.dataReader;
  const controller = useMemo(
    () =>
      connection
        ? new WorkoutJournalStore(
            storage.account(connection.origin, connection.userId),
            queueConnection(connection, 'journal'),
            randomUUID,
            Date.now,
            uploaded,
            {
              heldPreview: (sessionId, deload) =>
                resources?.heldGoodCopy(sessionPreparationSpec(sessionId, deload)) ?? null,
            },
          )
        : null,
    [storage, connection, uploaded, resources],
  );
  return (
    <WorkoutJournalStateProvider controller={controller}>
      {children}
    </WorkoutJournalStateProvider>
  );
}

export function WorkoutJournalStateProvider({
  controller,
  children,
}: PropsWithChildren<{ controller: WorkoutJournalStore | null }>) {
  const state = useSyncExternalStore(
    controller?.subscribe ?? emptySubscribe,
    controller?.getSnapshot ?? emptySnapshot,
    controller?.getSnapshot ?? emptySnapshot,
  );
  // A layout effect, so the saved-copy read the start-up gate waits for queues before every store
  // whose passive effect would otherwise go first (#4390).
  useLayoutEffect(() => {
    if (!controller) {
      return;
    }
    void controller.initialize();
    const pace = pacedSync(() => void controller.sync(), 'journal', () => AppState.currentState === 'active');
    const listener = onResume(pace.resume);
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
      }
    }, 60_000);
    return () => {
      pace.remove();
      listener.remove();
      clearInterval(retry);
      controller.cancel();
    };
  }, [controller]);
  // One object per journal change: this provider re-renders on every workout-context publish, and a
  // fresh value each time re-rendered every reader of the whole context.
  const value = useMemo(() => ({ ...state, controller }), [state, controller]);
  return (
    <ControllerContext.Provider value={controller}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </ControllerContext.Provider>
  );
}

/**
 * #4388. Subscribes to one slice of the journal, in the shape of `useNutritionSelector`: the
 * component re-renders only when `select`'s result changes by identity, so `select` must return a
 * stable reference for an unchanged input (a field of the state, or `journal-selectors.ts`). A
 * publish of the busy or save status alone no longer re-renders a reader of the workouts.
 */
export function useJournalSelector<T>(
  select: (state: JournalState, controller: WorkoutJournalStore | null) => T,
): T {
  const controller = useContext(ControllerContext);
  const get = () => select(controller?.getSnapshot() ?? empty, controller);
  return useSyncExternalStore(controller?.subscribe ?? emptySubscribe, get, () =>
    select(empty, controller),
  );
}

/**
 * The unit each lift is logged in, by session-exercise id: what its set card's toggle last chose
 * (#4072). Empty outside the provider, so a list that only reads labels never needs one.
 */
export function useWeightUnits() {
  return useContext(Context)?.data.preferences.units ?? {};
}

/**
 * The unit each lift is logged in, by lift name (#4226), as a lookup. Reads the durable per-name map
 * first and the saved workouts only as a fallback; falls back to kg outside the provider.
 */
export function useWeightUnitsByName() {
  const data = useContext(Context)?.data;
  const workouts = data?.workouts;
  const saved = data?.preferences.unitsByName;
  return useMemo(() => {
    const scanned = weightUnitsByName(workouts ?? []);
    return (name: string) => weightUnitForName(name, saved ?? {}, scanned);
  }, [workouts, saved]);
}

/** The journal when a provider is above, else null: for a card that only reads it for labels. */
export function useWorkoutJournalOptional() {
  return useContext(Context);
}

export function useWorkoutJournal() {
  const value = useContext(Context);
  if (!value) {
    throw new Error('WorkoutJournalProvider is required.');
  }
  return value;
}
