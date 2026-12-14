import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import type { TrialId } from '../registry';
import { forgetTrialViews } from './trial-resources';
import { SLEEP_NEED_KEY } from './sleep-debt';
import { clearHeldSleepNeed } from './useSleepNeed';
import {
  heldTrialState,
  holdTrialState,
  readTrialState,
  trialGate,
  trialsAccountKey,
  updateTrialOrRestore,
  failedAfterWrite,
  type TrialRecord,
  type TrialState,
} from './trial-state';

/**
 * This account's trial switches and notes, read from the phone. The last state seen for the account is
 * shown at once on a repeat visit; null only on the first, until the read lands.
 */
export function useTrials() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const resources = useWorkoutResources();
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  // The state belongs to the account it was read for: a different account never sees this one's.
  const [read, setRead] = useState<{ key: string | null; state: TrialState } | null>(null);
  const state = read && read.key === accountKey ? read.state : heldTrialState(accountKey);
  // Which trial's change did not save, so the hub can say so on that card.
  const [failedId, setFailedId] = useState<TrialId | null>(null);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readTrialState(scoped).then((value) => {
        if (!live) return;
        holdTrialState(accountKey, value);
        setRead({ key: accountKey, state: value });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const change = useCallback(
    (id: TrialId, patch: Partial<TrialRecord>) => {
      if (!scoped) return;
      setFailedId(null);
      // Shown at once; the saved state replaces it when the write lands.
      setRead((value) => {
        const base = value && value.key === accountKey ? value.state : heldTrialState(accountKey);
        if (!base) return value;
        const next = { ...base, [id]: { ...base[id], ...patch } };
        holdTrialState(accountKey, next);
        return { key: accountKey, state: next };
      });
      // Turned off, a trial leaves none of its data on the phone, except what a trial still on reads too.
      if (patch.on === false) {
        const held = heldTrialState(accountKey);
        const stillOn = held ? (Object.keys(held) as TrialId[]).filter((other) => other !== id && held[other]?.on) : [];
        void forgetTrialViews(resources, id, stillOn).catch(() => undefined);
        // The sleep debt trial's typed need is its own data: it goes with the trial.
        if (id === 'sleep-debt') {
          clearHeldSleepNeed();
          void scoped.remove(SLEEP_NEED_KEY).catch(() => undefined);
        }
      }
      // A write that fails puts back what is really on the phone, so a change never stays shown unsaved.
      void updateTrialOrRestore(scoped, id, patch).then((saved) => {
        holdTrialState(accountKey, saved.state);
        setRead({ key: accountKey, state: saved.state });
        setFailedId((current) => failedAfterWrite(current, id, saved.ok));
      });
    },
    [scoped, accountKey, resources],
  );
  return { state, signedIn: !!scoped, saveFailed: failedId !== null, failedId, change };
}

/**
 * A trial's own screen asks this first: it shows and reads nothing unless the trial is on, and
 * records the day it was opened.
 */
export function useTrialGate(id: TrialId, today: string) {
  const { state, change } = useTrials();
  const gate = trialGate(state, id);
  const opened = state?.[id].lastOpened ?? null;
  useEffect(() => {
    if (gate === 'on' && opened !== today) change(id, { lastOpened: today });
  }, [gate, opened, today, id, change]);
  return gate;
}

/**
 * Whether a trial is on, for a screen that is not the trial's own (a friend's profile shows a section for
 * a trial that is on). It reads the same switch and records nothing: only the trial's own screen marks
 * it opened. Off or not yet known, the section is not drawn and asks for nothing.
 */
export function useTrialGateQuiet(id: TrialId) {
  return trialGate(useTrials().state, id);
}
