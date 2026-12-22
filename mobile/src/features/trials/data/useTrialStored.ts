import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScopedStorage } from '../../../core/storage/LocalStorage';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { trialsAccountKey } from './trial-state';
import { removeWithCopies, startAgain } from './damaged';
import { loadStored, mayWriteStored } from './stored-read';
import { held, heldStoredKey, replaceHeld, watchHeld } from './held-stored';

export { clearHeldTrialStored, heldStoredKey } from './held-stored';

/**
 * A value the person typed in a Trial (a lift target, a warm-up ladder), kept on this phone under the
 * account's own key and never sent anywhere. Switching the Trial off does not touch it (#4788): only the
 * views the Trial read are forgotten. `loaded` is false until it is read; a failed save leaves
 * `saveFailed` true and the screen on the value it was given.
 *
 * `inTurn` is for a key something else also writes (the trainer's two, `trainer-stores.ts`): every write then
 * waits its turn on that queue, a change given as a function is applied to what the phone holds at that moment,
 * and the screen takes the value once it is written.
 */
export function useTrialStored<T>(
  storageKey: string,
  read: (storage: ScopedStorage) => Promise<T>,
  save: (storage: ScopedStorage, value: T) => Promise<void>,
  empty: () => T,
  inTurn?: (work: () => Promise<void>) => Promise<void>,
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
    (next: T | ((now: T) => T), onSaved?: () => void) => {
      if (!scoped) return;
      // Nothing is written until a read has succeeded: an unread key may hold what the person typed.
      const known = state && state.key === accountKey ? state.value : accountKey ? held.get(heldStoredKey(accountKey, storageKey)) : undefined;
      if (!mayWriteStored(known)) {
        setRefused(true);
        return;
      }
      setRefused(false);
      const apply = typeof next === 'function' ? (next as (now: T) => T) : null;
      const show = (value: T) => {
        if (accountKey) held.set(heldStoredKey(accountKey, storageKey), value);
        setState({ key: accountKey, value });
      };
      // An emptied value is a delete: the key goes with its `.damaged` copies, not an empty value written over it (#4932).
      const write = (value: T) =>
        JSON.stringify(value) === JSON.stringify(empty()) ? removeWithCopies(scoped, storageKey) : save(scoped, value);
      setSaveFailed(false);
      const mine = ++saveSeq.current;
      let written: Promise<void>;
      if (inTurn) {
        written = inTurn(async () => {
          // A whole value (a delete) needs no read; a change is made to what is stored now.
          const now = apply ? await read(scoped) : null;
          const value = apply ? apply(now as T) : (next as T);
          if (value !== now) await write(value);
          if (accountKey) replaceHeld(heldStoredKey(accountKey, storageKey), value);
        });
      } else {
        const value = apply ? apply(known as T) : (next as T);
        show(value);
        written = write(value);
      }
      // `onSaved` runs only once the write has reached this phone (the reminder is announced then, never before).
      void written.then(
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
    if (!scoped) return;
    const remove = () => startAgain(scoped, storageKey);
    void (inTurn ? inTurn(remove) : remove()).then(retry, () => undefined);
  }, [scoped, storageKey, retry, inTurn]);
  return { loaded: !!current, failed, retry, startAgain: failed && damaged ? startOver : undefined, refused, value: current ?? empty(), saveFailed, change };
}
