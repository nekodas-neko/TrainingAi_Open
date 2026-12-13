import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { readThreshold, saveThreshold } from './protein-meals';
import { trialsAccountKey } from './trial-state';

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
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readThreshold(scoped).then((grams) => {
        if (live) setRead({ key: accountKey, grams });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const set = useCallback(
    (grams: number | null) => {
      if (!scoped) return;
      setRead({ key: accountKey, grams });
      void saveThreshold(scoped, grams).catch(() => undefined);
    },
    [scoped, accountKey],
  );
  const current = read && read.key === accountKey ? read : null;
  return { loaded: !!current, grams: current?.grams ?? null, set };
}
