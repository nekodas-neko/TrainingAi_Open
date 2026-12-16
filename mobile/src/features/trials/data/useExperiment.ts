import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { trialsAccountKey } from './trial-state';
import { startAgain } from './damaged';
import { loadStored } from './stored-read';
import {
  endExperiment,
  heldExperiment,
  holdExperiment,
  EXPERIMENT_KEY,
  readExperiment,
  startExperiment,
  type Experiment,
} from './experiment';

/**
 * This account's one experiment, from the phone. `undefined` only on a first visit, until it is read;
 * the last value seen for the account shows at once after that.
 */
export function useExperiment() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [read, setRead] = useState<{ key: string | null; value: Experiment | null } | null>(null);
  const experiment = read && read.key === accountKey ? read.value : heldExperiment(accountKey);
  const [saveFailed, setSaveFailed] = useState(false);
  const set = useCallback(
    (value: Experiment | null) => {
      holdExperiment(accountKey, value);
      setRead({ key: accountKey, value });
    },
    [accountKey],
  );
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, readExperiment).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(accountKey ?? '');
          return;
        }
        setDamaged(false);
        setReadFailed(null);
        set(result.value);
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, set, accountKey, attempt]);
  const start = useCallback(
    (value: Experiment) => {
      // Not read yet (or unreadable): a running experiment may be stored, and starting would replace it.
      if (!scoped || experiment === undefined) return;
      setSaveFailed(false);
      set(value);
      void startExperiment(scoped, value).catch(() => setSaveFailed(true));
    },
    [scoped, set, experiment],
  );
  const end = useCallback(() => {
    if (!scoped || experiment === undefined) return;
    setSaveFailed(false);
    set(null);
    void endExperiment(scoped).catch(() => setSaveFailed(true));
  }, [scoped, set, experiment]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, EXPERIMENT_KEY).then(retry, () => undefined);
  }, [scoped, retry]);
  const failed = experiment === undefined && readFailed === (accountKey ?? '');
  return { experiment, readFailed: failed, retry, startAgain: failed && damaged ? startOver : undefined, saveFailed, start, end };
}
