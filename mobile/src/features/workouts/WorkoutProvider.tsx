import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { useAccountContext } from '../account/AccountProvider';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { WorkoutCatalogStore, type CatalogState } from './WorkoutCatalogStore';
import { onResume } from '../../core/sync/resume';
import { deviceTimezone } from '../../shared/device-timezone.ts';

type WorkoutContext = CatalogState & {
  signedIn: boolean;
  accountLoading: boolean;
  refresh: () => void;
  refreshIfStale: () => void;
  invalidate: (options?: { background?: boolean }) => void;
  timezone: string;
};
const Context = createContext<WorkoutContext | null>(null);
// `refreshIfStale` alone: it changes only with the account, so a reader of it (the app shell)
// does not re-render on catalog publishes (#4777).
const RefreshContext = createContext<(() => void) | null>(null);
const empty: CatalogState = {
  cacheReady: false,
  status: 'loading',
  catalog: null,
  refreshing: false,
  refreshingManually: false,
  source: null,
  notice: null,
};
const subscribeEmpty = () => () => {};
const snapshotEmpty = () => empty;

export function WorkoutProvider({ children }: PropsWithChildren) {
  const account = useAccountContext();
  const storage = useLocalStorage();
  const reader = account.dataReader;
  const controller = useMemo(
    () =>
      reader
        ? new WorkoutCatalogStore(storage.account(reader.origin, reader.userId), reader)
        : null,
    [storage, reader],
  );
  return (
    <WorkoutCatalogProvider
      controller={controller}
      accountLoading={account.state.status === 'loading' || account.state.status === 'checking'}
      timezone={reader?.timezone ?? deviceTimezone()}
    >
      {children}
    </WorkoutCatalogProvider>
  );
}

export function WorkoutCatalogProvider({
  controller,
  accountLoading = false,
  timezone = deviceTimezone(),
  children,
}: PropsWithChildren<{
  controller: WorkoutCatalogStore | null;
  accountLoading?: boolean;
  timezone?: string;
}>) {
  const state = useSyncExternalStore(
    controller?.subscribe ?? subscribeEmpty,
    controller?.getSnapshot ?? snapshotEmpty,
    controller?.getSnapshot ?? snapshotEmpty,
  );
  // A layout effect, so the saved-copy read the start-up gate waits for queues before every store
  // whose passive effect would otherwise go first (#4390).
  useLayoutEffect(() => {
    if (!controller) {
      return;
    }
    void controller.initialize();
    const listener = onResume(() => {
      void controller.refreshIfStale();
    });
    return () => {
      listener.remove();
      controller.cancel();
    };
  }, [controller]);
  const refresh = useCallback(() => {
    void controller?.refresh();
  }, [controller]);
  const refreshIfStale = useCallback(() => {
    void controller?.refreshIfStale();
  }, [controller]);
  const invalidate = useCallback((options?: { background?: boolean }) => {
    void controller?.invalidate(options);
  }, [controller]);
  // One object per change, so a re-render of this provider alone does not re-render its readers.
  const value = useMemo(
    () => ({
      ...state,
      signedIn: controller !== null,
      accountLoading,
      refresh,
      refreshIfStale,
      invalidate,
      timezone,
    }),
    [state, controller, accountLoading, refresh, refreshIfStale, invalidate, timezone],
  );
  return (
    <RefreshContext.Provider value={refreshIfStale}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </RefreshContext.Provider>
  );
}

export function useWorkoutRefreshIfStale() {
  const value = useContext(RefreshContext);
  if (!value) {
    throw new Error('WorkoutProvider is required.');
  }
  return value;
}

export function useWorkoutContext() {
  const value = useContext(Context);
  if (!value) {
    throw new Error('WorkoutProvider is required.');
  }
  return value;
}
