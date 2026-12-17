import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { startAgain } from './damaged';
import { loadStored } from './stored-read';
import type { StandardsSex } from '@trainingai/shared/health/strength-standards';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { STRENGTH_SEX_KEY, clearSexAnswer, heldSexAnswer, holdSexAnswer, readSexAnswer, saveSexAnswer } from './strength-trial';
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
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, readSexAnswer).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(accountKey ?? '');
          return;
        }
        setDamaged(false);
        setReadFailed(null);
        holdSexAnswer(accountKey, result.value);
        setRead({ key: accountKey, sex: result.value });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey, attempt]);
  const [refused, setRefused] = useState(false);
  // The last save of the answer (or of clearing it) did not reach this phone; the screen says so (#4874).
  const [saveFailed, setSaveFailed] = useState(false);
  // A save that fails after a newer one began is ignored: only the latest save speaks for the note.
  const saveSeq = useRef(0);
  // Nothing is written until the answer has been read (or this run already saw it): an unread key may hold one.
  const answerKnown = !!scoped && ((!!read && read.key === accountKey) || heldSexAnswer(accountKey) !== undefined);
  const answer = useCallback(
    (sex: StandardsSex) => {
      if (!scoped) return;
      if (!answerKnown) {
        setRefused(true);
        return;
      }
      setRefused(false);
      holdSexAnswer(accountKey, sex);
      setRead({ key: accountKey, sex });
      setSaveFailed(false);
      const mine = ++saveSeq.current;
      void saveSexAnswer(scoped, sex).catch(() => {
        if (saveSeq.current === mine) setSaveFailed(true);
      });
    },
    [scoped, accountKey, answerKnown],
  );
  // "Change table": forget the answer so the question is asked again.
  const clear = useCallback(() => {
    if (!scoped) return;
    if (!answerKnown) {
      setRefused(true);
      return;
    }
    setRefused(false);
    holdSexAnswer(accountKey, null);
    setRead({ key: accountKey, sex: null });
    setSaveFailed(false);
    const mine = ++saveSeq.current;
    void clearSexAnswer(scoped).catch(() => {
      if (saveSeq.current === mine) setSaveFailed(true);
    });
  }, [scoped, accountKey, answerKnown]);
  const held = heldSexAnswer(accountKey);
  const current = read && read.key === accountKey ? read : held !== undefined ? { key: accountKey, sex: held } : null;
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const failed = !current && readFailed === (accountKey ?? '');
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, STRENGTH_SEX_KEY).then(retry, () => undefined);
  }, [scoped, retry]);
  return { loaded: !!current, failed, retry, startAgain: failed && damaged ? startOver : undefined, refused, saveFailed, sex: current?.sex ?? null, answer, clear };
}
