import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ScopedStorage } from '../../../core/storage/LocalStorage';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { trialsAccountKey } from './trial-state';
import { registerAccountCache } from '../../../core/account-caches';

// The last value read or saved per account and key in this run, so a repeat visit never waits on storage.
const held = new Map<string, unknown>();
export const clearHeldTrialStored = registerAccountCache(() => held.clear());
export const heldStoredKey = (accountKey: string, storageKey: string) => `${accountKey}|${storageKey}`;

/**
 * A value the person typed in a Trial (a lift target, a warm-up ladder), kept on this phone under the
 * account's own key and never sent anywhere. Switching the Trial off does not touch it (#4788): only the
 * views the Trial read are forgotten. `loaded` is false until it is read; a failed save leaves
 * `saveFailed` true and the screen on the value it was given.
 */
export function useTrialStored<T>(
  storageKey: string,
  read: (storage: ScopedStorage) => Promise<T>,
  save: (storage: ScopedStorage, value: T) => Promise<void>,
  empty: () => T,
) {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [state, setState] = useState<{ key: string | null; value: T } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void read(scoped).then((value) => {
        if (!live) return;
        if (accountKey) held.set(heldStoredKey(accountKey, storageKey), value);
        setState({ key: accountKey, value });
      });
    }
    return () => {
      live = false;
    };
    // `read` is a module-level function of the caller: it never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, accountKey, storageKey]);
  const heldValue = accountKey ? (held.get(heldStoredKey(accountKey, storageKey)) as T | undefined) : undefined;
  const current = state && state.key === accountKey ? state.value : (heldValue ?? null);
  const change = useCallback(
    (next: T) => {
      if (!scoped) return;
      if (accountKey) held.set(heldStoredKey(accountKey, storageKey), next);
      setState({ key: accountKey, value: next });
      setSaveFailed(false);
      void save(scoped, next).catch(() => setSaveFailed(true));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoped, accountKey, storageKey],
  );
  return { loaded: !!current, value: current ?? empty(), saveFailed, change };
}
