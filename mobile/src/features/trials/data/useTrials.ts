import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import type { TrialId } from '../registry';
import { loadStored } from './stored-read';
import { startAgain } from './damaged';
import { forgetTrialViews } from './trial-resources';
import { held as heldStored, heldStoredKey } from './held-stored';
import { SINCE_KEY, forgetSeen, type SinceStamp } from './since-you-looked';
import {
  TRIALS_KEY,
  heldTrialState,
  holdTrialState,
  readTrialState,
  subscribeTrialState,
  trialGate,
  trialsAccountKey,
  createWriteTracker,
  failedIdFor,
  failedWriteAfter,
  writeTrialChange,
  type FailedWrite,
  type TrialRecord,
  type TrialState,
} from './trial-state';

/**
 * This account's trial switches and notes, read from the phone. The last state seen for the account is
 * shown at once on a repeat visit; null only on the first, until the read lands.
 *
 * `same` is for a holder that reads one Trial's part of the state: a newer state it calls the same as the
 * one shown does not re-render it, so a note typed in another Trial (a save per keystroke, #4740) leaves it
 * alone. The state such a holder returns is only as fresh as the part it compares.
 */
export function useTrials(same?: (shown: TrialState, next: TrialState) => boolean) {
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
  const shownRef = useRef(state);
  shownRef.current = state;
  // Which trial's change did not save, so the hub can say so on that card.
  // Kept with its account, like `read`, so a switch of account does not carry the line over (#4743).
  const [failed, setFailed] = useState<FailedWrite | null>(null);
  const failedId = failedIdFor(failed, accountKey);
  const writes = useRef(createWriteTracker());
  // A read that failed is not "everything is off" (#4824): the screen keeps the switches it last read, says
  // it could not read them, and offers Retry. Nothing is written over what is stored.
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The switches are there but damaged (#4828): kept as they are until the person chooses to start again.
  const [damaged, setDamaged] = useState(false);
  useEffect(() => {
    let live = true;
    if (scoped) {
      void loadStored(scoped, readTrialState).then((result) => {
        if (!live) return;
        if (!result.ok) {
          setDamaged(result.damaged);
          setReadFailed(accountKey ?? '');
          return;
        }
        const value = result.value;
        setDamaged(false);
        setReadFailed(null);
        holdTrialState(accountKey, value);
        setRead({ key: accountKey, state: value });
      });
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const startOver = useCallback(() => {
    if (scoped) void startAgain(scoped, TRIALS_KEY).then(retry, () => undefined);
  }, [scoped, retry]);
  // Another screen of this account wrote a newer state (a Trial recording that it was opened): show it.
  useEffect(
    () =>
      subscribeTrialState(accountKey, (next) => {
        const shown = shownRef.current;
        if (shown && shown !== next && same?.(shown, next)) return;
        setRead((value) => (value && value.key === accountKey && value.state === next ? value : { key: accountKey, state: next }));
      }),
    [accountKey, same],
  );
  const change = useCallback(
    (id: TrialId, patch: Partial<TrialRecord>) => {
      if (!scoped) return;
      setFailed(null);
      // Shown at once; the saved state replaces it when the write lands.
      // The held copy is the newest this run has seen for the account, across every open screen. Holding it
      // tells the others; the update below only shows it here.
      const base = heldTrialState(accountKey);
      const before = base;
      if (base) {
        const next = { ...base, [id]: { ...base[id], ...patch } };
        holdTrialState(accountKey, next);
        setRead({ key: accountKey, state: next });
      }
      // Turned off, a trial leaves none of its data on the phone, except what a trial still on reads too.
      if (patch.on === false) {
        const held = heldTrialState(accountKey);
        const stillOn = held ? (Object.keys(held) as TrialId[]).filter((other) => other !== id && held[other]?.on) : [];
        void forgetTrialViews(resources, id, stillOn).catch(() => undefined);
        // Which friends' events were seen is not kept once the Trial is off (#4854); the server's time is.
        if (id === 'friends-weekly') {
          if (accountKey) {
            const stamp = heldStored.get(heldStoredKey(accountKey, SINCE_KEY)) as SinceStamp | undefined;
            if (stamp) heldStored.set(heldStoredKey(accountKey, SINCE_KEY), { ...stamp, seen: null });
          }
          void forgetSeen(scoped).catch(() => undefined);
        }
      }
      // A write that fails puts back what is really on the phone, so a change never stays shown unsaved.
      // Only the newest write to this trial reports: a slow restore read from an older failure must not
      // put back older text or a failure line over a newer save (#4743).
      void writeTrialChange(writes.current, scoped, accountKey, id, patch, (saved) => {
        // The phone could not be read after a failed write: put back what was shown before the change.
        const next = saved.state ?? (saved.ok ? null : before);
        if (next) {
          holdTrialState(accountKey, next);
          setRead({ key: accountKey, state: next });
        }
        setFailed((current) => failedWriteAfter(current, accountKey, id, saved.ok));
      });
    },
    [scoped, accountKey, resources],
  );
  return {
    state,
    signedIn: !!scoped,
    saveFailed: failedId !== null,
    failedId,
    readFailed: readFailed === (accountKey ?? ''),
    retry,
    startAgain: readFailed === (accountKey ?? '') && damaged ? startOver : undefined,
    change,
  };
}

/**
 * A trial's own screen asks this first: it shows and reads nothing unless the trial is on, and
 * records the day it was opened.
 */
export function useTrialGate(id: TrialId, today: string) {
  return useTrialGateWithRetry(id, today).gate;
}

/** The same, with the switches' own retry, for a screen that draws the failed gate itself. */
export function useTrialGateWithRetry(id: TrialId, today: string) {
  const { state, change, readFailed, retry } = useTrials();
  const gate = trialGate(state, id, readFailed);
  const opened = state?.[id].lastOpened ?? null;
  const surfacesOff = state?.[id].surfacesOff === true;
  useEffect(() => {
    if (gate === 'on' && (opened !== today || surfacesOff)) change(id, { lastOpened: today, ...(surfacesOff ? { surfacesOff: undefined } : {}) });
  }, [gate, opened, surfacesOff, today, id, change]);
  return { gate, retry };
}

/**
 * Whether a trial is on, for a screen that is not the trial's own (a friend's profile shows a section for
 * a trial that is on). It reads the same switch and records nothing: only the trial's own screen marks
 * it opened. Off or not yet known, the section is not drawn and asks for nothing.
 */
export function useTrialGateQuiet(id: TrialId) {
  const same = useCallback((shown: TrialState, next: TrialState) => shown[id].on === next[id].on, [id]);
  return trialGate(useTrials(same).state, id);
}

/**
 * The gate for what a joined Trial shows outside its own screen (a badge, a button elsewhere). Off also while the
 * join still holds those back: the Trials that showed them were off, and the joined screen has not been opened.
 */
export function useTrialSurfaceGate(id: TrialId) {
  const same = useCallback((shown: TrialState, next: TrialState) => shown[id].on === next[id].on && shown[id].surfacesOff === next[id].surfacesOff, [id]);
  const { state } = useTrials(same);
  return state?.[id].surfacesOff ? ('off' as const) : trialGate(state, id);
}
