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
import { useAccountContext } from '../../account/AccountProvider';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useWorkoutContext } from '../WorkoutProvider';
import { useWorkoutResources } from './WorkoutDataProvider';
import { HistoryOutbox, type HistoryQueueState } from './HistoryOutbox';
import { healthReadPaths } from '../../../core/sync/health-invalidation';
import { calendarSpec, daySpec } from './models';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';

const Context = createContext<HistoryOutbox | null>(null);
const empty: HistoryQueueState = {
  ready: false,
  operations: [],
  unreadable: [],
  setAside: [],
  syncing: false,
  error: null,
};
const noSubscribe = () => () => {};
export function HistoryQueueProvider({ children }: PropsWithChildren) {
  const account = useAccountContext();
  const storage = useLocalStorage();
  const resources = useWorkoutResources();
  const workouts = useWorkoutContext();
  const invalidateWorkouts = workouts.invalidate;
  const connection = account.dataReader;
  const queue = useMemo(
    () =>
      connection
        ? new HistoryOutbox(
            storage.account(connection.origin, connection.userId),
            queueConnection(connection, 'history'),
            randomUUID,
            (change) => {
              if (change) {
                resources?.applyHistory(change);
              }
              resources?.invalidate([
                '/api/day-log',
                '/api/workout-sessions/day',
                '/api/calendar-data',
                '/api/streak-data',
                '/api/exercise-history',
                '/api/strength-trend',
                '/api/personal-records',
                '/api/weekly-stats',
                '/api/program-week',
                // An edited or deleted record changes the weights the next session suggests, and ends
                // the hold on a session preview taken before it (#4557).
                '/api/workout-data',
                ...(!change ? healthReadPaths : []),
              ]);
              if (!change) {
                void resources?.refreshVisible();
              }
              invalidateWorkouts();
            },
            Date.now,
            async (change, superseded) => {
              const date = change.date.replace(/\//g, '-');
              await Promise.all([
                resources?.rememberHistory(change, superseded),
                resources?.resave(daySpec(date)),
                resources?.resave(
                  calendarSpec(Number(date.slice(0, 4)), Number(date.slice(5, 7))),
                ),
              ]);
            },
          )
        : null,
    [storage, connection, resources, invalidateWorkouts],
  );
  return <HistoryQueueStateProvider queue={queue}>{children}</HistoryQueueStateProvider>;
}
export function HistoryQueueStateProvider({
  queue,
  children,
}: PropsWithChildren<{ queue: HistoryOutbox | null }>) {
  useEffect(() => {
    void queue?.initialize();
    const pace = pacedSync(() => void queue?.sync(), 'history', () => AppState.currentState === 'active');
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
      queue?.cancel();
    };
  }, [queue]);
  return <Context.Provider value={queue}>{children}</Context.Provider>;
}
export function useHistoryQueue() {
  const queue = useContext(Context);
  const state = useSyncExternalStore(
    queue?.subscribe ?? noSubscribe,
    queue?.getSnapshot ?? (() => empty),
    () => empty,
  );
  return { ...state, queue };
}
