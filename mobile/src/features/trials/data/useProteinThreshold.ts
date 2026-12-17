import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { PROTEIN_THRESHOLD_KEY, readThreshold, saveThreshold } from './protein-meals';
import { trialsAccountKey } from './trial-state';
import { startAgain } from './damaged';
import { loadStored, mayWriteStored } from './stored-read';

/**
 * The protein threshold the person set for a meal, kept on this phone under the account's own key and
 * never sent anywhere. `loaded` is false until it is read; none is set until the person sets one.
 */
export function useProteinThreshold() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [read, setRead] = useState<{ key: string | null; grams: number | null } | null>(null);
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState(false);
  // The last save did not reach this phone; the screen says so (#4874).
  const [saveFailed, setSaveFailed] = useState(false);
  // A save that fails after a newer one began is ignored: only the latest save speaks for the note.
  const saveSeq = useRef(0);
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, readThreshold).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(accountKey ?? '');
          return;
        }
        setDamaged(false);
        setReadFailed(null);
        setRead({ key: accountKey, grams: result.value });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey, attempt]);
  const set = useCallback(
    (grams: number | null) => {
      if (!scoped) return;
      // The amount on the phone is unread until a read succeeds: a write now could replace it.
      if (!mayWriteStored(read && read.key === accountKey ? read : null)) {
        setRefused(true);
        return;
      }
      setRefused(false);
      setRead({ key: accountKey, grams });
      setSaveFailed(false);
      const mine = ++saveSeq.current;
      void saveThreshold(scoped, grams).catch(() => {
        if (saveSeq.current === mine) setSaveFailed(true);
      });
    },
    [scoped, accountKey, read],
  );
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = read && read.key === accountKey ? read : null;
  const failed = !current && readFailed === (accountKey ?? '');
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, PROTEIN_THRESHOLD_KEY).then(retry, () => undefined);
  }, [scoped, retry]);
  return { loaded: !!current, failed, retry, startAgain: failed && damaged ? startOver : undefined, refused, saveFailed, grams: current?.grams ?? null, set };
}
