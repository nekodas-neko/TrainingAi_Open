import { useCallback, useEffect, useMemo, useState } from 'react';
import { registerAccountCache } from '../../../core/account-caches';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { emptyNeed, readNeed, saveNeed, setPaused, type SleepNeedState } from './sleep-debt';
import { trialsAccountKey } from './trial-state';

// The last state read or saved per account in this run, so a repeat visit never waits on storage.
const held = new Map<string, SleepNeedState>();
export const clearHeldSleepNeed = registerAccountCache(() => held.clear());

/**
 * The sleep need the person typed and their pauses, kept on this phone under the account's own key and
 * never sent anywhere. `loaded` is false until it is read, so the question is not asked of someone who
 * already answered. A save that fails leaves `saveFailed` true and the screen's own value as it was.
 */
export function useSleepNeed(today: string) {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [read, setRead] = useState<{ key: string | null; state: SleepNeedState } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readNeed(scoped).then((state) => {
        if (!live) return;
        if (accountKey) held.set(accountKey, state);
        setRead({ key: accountKey, state });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const heldState = accountKey ? held.get(accountKey) : undefined;
  const current = read && read.key === accountKey ? read.state : (heldState ?? null);
  const change = useCallback(
    (next: SleepNeedState) => {
      if (!scoped) return;
      if (accountKey) held.set(accountKey, next);
      setRead({ key: accountKey, state: next });
      setSaveFailed(false);
      void saveNeed(scoped, next).catch(() => setSaveFailed(true));
    },
    [scoped, accountKey],
  );
  const state = current ?? emptyNeed();
  return {
    loaded: !!current,
    state,
    saveFailed,
    setNeed: (needMinutes: number | null) => change({ ...state, needMinutes }),
    setPaused: (paused: boolean) => change(setPaused(state, paused, today)),
  };
}
