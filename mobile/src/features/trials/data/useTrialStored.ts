import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScopedStorage } from '../../../core/storage/LocalStorage';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { trialsAccountKey } from './trial-state';
import { removeWithCopies, startAgain } from './damaged';
import { loadStored, mayWriteStored } from './stored-read';
import { held, heldStoredKey, watchHeld } from './held-stored';

export { clearHeldTrialStored, heldStoredKey } from './held-stored';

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
  // A save that fails after a newer one began is ignored: only the latest save speaks for the note.
  const saveSeq = useRef(0);
  // The read that last failed, for this account and key. A later good read clears it; Retry asks again.
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState(false);
  // The read failed because the value is damaged, not because storage could not answer (#4828).
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, read).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(heldStoredKey(accountKey ?? '', storageKey));
          return;
        }
        setDamaged(false);
        setReadFailed(null);
        if (accountKey) held.set(heldStoredKey(accountKey, storageKey), result.value);
        setState({ key: accountKey, value: result.value });
      });
    }
    return () => {
      live = false;
    };
    // `read` is a module-level function of the caller: it never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, accountKey, storageKey, attempt]);
  // A prune while this screen is open: without this its next save would write the removed entries back (#4943).
  useEffect(
    () =>
      watchHeld((changed) => {
        if (accountKey && changed === heldStoredKey(accountKey, storageKey)) setState({ key: accountKey, value: held.get(changed) as T });
      }),
    [accountKey, storageKey],
  );
  const heldValue = accountKey ? (held.get(heldStoredKey(accountKey, storageKey)) as T | undefined) : undefined;
  const current = state && state.key === accountKey ? state.value : (heldValue ?? null);
  const change = useCallback(
    (next: T, onSaved?: () => void) => {
      if (!scoped) return;
      // Nothing is written until a read has succeeded: an unread key may hold what the person typed.
      const known = state && state.key === accountKey ? state.value : accountKey ? held.get(heldStoredKey(accountKey, storageKey)) : undefined;
      if (!mayWriteStored(known)) {
        setRefused(true);
        return;
      }
      setRefused(false);
      if (accountKey) held.set(heldStoredKey(accountKey, storageKey), next);
      setState({ key: accountKey, value: next });
      setSaveFailed(false);
      const mine = ++saveSeq.current;
      // `onSaved` runs only once the write has reached this phone (the reminder is announced then, never before).
      // An emptied value is a delete: the key goes with its `.damaged` copies, not an empty value written over it (#4932).
      const emptied = JSON.stringify(next) === JSON.stringify(empty());
      void (emptied ? removeWithCopies(scoped, storageKey) : save(scoped, next)).then(
        () => onSaved?.(),
        () => {
          if (saveSeq.current === mine) setSaveFailed(true);
        },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoped, accountKey, storageKey, state],
  );
  const failed = !current && readFailed === heldStoredKey(accountKey ?? '', storageKey);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // The person's choice to start again after a damaged value: removes this key only, then reads it again.
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, storageKey).then(retry, () => undefined);
  }, [scoped, storageKey, retry]);
  return { loaded: !!current, failed, retry, startAgain: failed && damaged ? startOver : undefined, refused, value: current ?? empty(), saveFailed, change };
}
