import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StandardsSex } from '@trainingai/shared/health/strength-standards';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { clearSexAnswer, heldSexAnswer, holdSexAnswer, readSexAnswer, saveSexAnswer } from './strength-trial';
import { trialsAccountKey } from './trial-state';

/**
 * Which standards table compares this account, when the account does not say: the answer given on the
 * phone, kept under the account's own key and never sent anywhere. `loaded` is false until it is read,
 * so the question is not asked of someone who already answered.
 */
export function useStrengthSex() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [read, setRead] = useState<{ key: string | null; sex: StandardsSex | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readSexAnswer(scoped).then((sex) => {
        if (!live) return;
        holdSexAnswer(accountKey, sex);
        setRead({ key: accountKey, sex });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const answer = useCallback(
    (sex: StandardsSex) => {
      if (!scoped) return;
      holdSexAnswer(accountKey, sex);
      setRead({ key: accountKey, sex });
      void saveSexAnswer(scoped, sex).catch(() => undefined);
    },
    [scoped, accountKey],
  );
  // "Change table": forget the answer so the question is asked again.
  const clear = useCallback(() => {
    if (!scoped) return;
    holdSexAnswer(accountKey, null);
    setRead({ key: accountKey, sex: null });
    void clearSexAnswer(scoped).catch(() => undefined);
  }, [scoped, accountKey]);
  const held = heldSexAnswer(accountKey);
  const current = read && read.key === accountKey ? read : held !== undefined ? { key: accountKey, sex: held } : null;
  return { loaded: !!current, sex: current?.sex ?? null, answer, clear };
}
