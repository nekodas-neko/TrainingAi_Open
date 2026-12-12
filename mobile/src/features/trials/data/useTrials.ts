import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import type { TrialId } from '../registry';
import { readTrialState, trialGate, updateTrial, type TrialRecord, type TrialState } from './trial-state';

/** This account's trial switches and notes, read from the phone; null until read. */
export function useTrials() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const scoped = useMemo(
    () => (connection ? storage.account(connection.origin, connection.userId) : null),
    [storage, connection],
  );
  const [state, setState] = useState<TrialState | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setState(null);
    if (scoped) void readTrialState(scoped).then((read) => live && setState(read));
    return () => {
      live = false;
    };
  }, [scoped]);
  const change = useCallback(
    (id: TrialId, patch: Partial<TrialRecord>) => {
      if (!scoped) return;
      setSaveFailed(false);
      // Shown at once; the saved state replaces it when the write lands.
      setState((value) => (value ? { ...value, [id]: { ...value[id], ...patch } } : value));
      void updateTrial(scoped, id, patch).then(
        (saved) => setState(saved),
        () => setSaveFailed(true),
      );
    },
    [scoped],
  );
  return { state, signedIn: !!scoped, saveFailed, change };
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
