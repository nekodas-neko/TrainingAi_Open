import { useCallback, useMemo, useRef } from 'react';
import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { held, heldStoredKey } from './held-stored';
import { SENT_RECORD_KEY, readRecord, saveRecord, withSend } from './sent-record';
import { trialsAccountKey } from './trial-state';
import { useTrialGateQuiet } from './useTrials';
import type { TrainerRelationshipRow } from './trainer-models';

/**
 * Keeps the body of a send that was answered with a success, while "What I sent" is switched on (#4876). It is
 * called after the answer and never before, so a refused or unanswered send is never recorded. A stored value
 * that cannot be read, or is damaged, is left exactly as it is: nothing is written over it. Writes are queued
 * one after another, so ten sends in a row keep all ten.
 */
export function useSentRecorder() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const on = useTrialGateQuiet('what-i-sent') === 'on';
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  return useCallback(
    (row: TrainerRelationshipRow, body: AssignProgramBody, programId: string) => {
      if (!on || !scoped || !row.traineeId) return;
      const traineeId = row.traineeId;
      const at = new Date().toISOString();
      queue.current = queue.current.then(async () => {
        try {
          const next = withSend(await readRecord(scoped), traineeId, { at, programId, body });
          await saveRecord(scoped, next);
          if (accountKey) held.set(heldStoredKey(accountKey, SENT_RECORD_KEY), next);
        } catch {
          // Not read or not saved: the key is as it was, and the send itself is unaffected.
        }
      });
    },
    [on, scoped, accountKey],
  );
}
