import { useCallback, useEffect, useMemo, useState } from 'react';
import { registerAccountCache } from '../../../core/account-caches';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { SLEEP_NEED_KEY, emptyNeed, readNeed, removeNeed, saveNeed, setPaused, type SleepNeedState } from './sleep-debt';
import { trialsAccountKey } from './trial-state';
import { startAgain } from './damaged';
import { loadStored, mayWriteStored } from './stored-read';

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
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState(false);
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, readNeed).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(accountKey ?? '');
          return;
        }
        setDamaged(false);
        setReadFailed(null);
        if (accountKey) held.set(accountKey, result.value);
        setRead({ key: accountKey, state: result.value });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey, attempt]);
  const heldState = accountKey ? held.get(accountKey) : undefined;
  const current = read && read.key === accountKey ? read.state : (heldState ?? null);
  const change = useCallback(
    (next: SleepNeedState) => {
      if (!scoped) return;
      // Nothing is written until a read has succeeded: an unread key may hold the need the person typed.
      if (!mayWriteStored(read && read.key === accountKey ? read.state : accountKey ? held.get(accountKey) : null)) {
        setRefused(true);
        return;
      }
      setRefused(false);
      if (accountKey) held.set(accountKey, next);
      setRead({ key: accountKey, state: next });
      setSaveFailed(false);
      void saveNeed(scoped, next).catch(() => setSaveFailed(true));
    },
    [scoped, accountKey, read],
  );
  const deleteNeed = useCallback(() => {
    if (!scoped) return;
    // Same guard as a change: an unread need is not deleted blind, and the person is told why.
    if (!mayWriteStored(read && read.key === accountKey ? read.state : accountKey ? held.get(accountKey) : null)) {
      setRefused(true);
      return;
    }
    setRefused(false);
    if (accountKey) held.set(accountKey, emptyNeed());
    setRead({ key: accountKey, state: emptyNeed() });
    setSaveFailed(false);
    void removeNeed(scoped).catch(() => setSaveFailed(true));
  }, [scoped, accountKey, read]);
  const state = current ?? emptyNeed();
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const failed = !current && readFailed === (accountKey ?? '');
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, SLEEP_NEED_KEY).then(retry, () => undefined);
  }, [scoped, retry]);
  return {
    loaded: !!current,
    failed,
    retry,
    startAgain: failed && damaged ? startOver : undefined,
    refused,
    state,
    saveFailed,
    setNeed: (needMinutes: number | null) => change({ ...state, needMinutes }),
    deleteNeed,
    setPaused: (paused: boolean) => change(setPaused(state, paused, today)),
  };
}
