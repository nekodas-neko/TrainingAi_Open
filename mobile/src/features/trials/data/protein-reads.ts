import { useEffect, useMemo } from 'react';
import { useNutritionSelector, useNutritionStore } from '../../nutrition/data/NutritionProvider';
import { askForDays, proteinReadsFrom } from './protein-store-reads';
import type { TrialGate } from './trial-state';

/**
 * The same, live: re-read when the nutrition state changes. The store holds a past day only once
 * something has opened it, so while the Trial is on each of the seven days is asked for (#4800); the
 * store answers from what it holds and fetches only a day it lacks or that is stale. Off, it asks for
 * nothing. Retry asks for every day again.
 */
export function useProteinReads(dates: readonly string[], gate: TrialGate) {
  const state = useNutritionSelector((s) => s);
  const store = useNutritionStore();
  const key = dates.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `dates`
  const reads = useMemo(() => proteinReadsFrom(state, dates), [state, key]);
  useEffect(() => {
    askForDays(store, key.split(','), gate);
  }, [gate, store, key]);
  const refresh = () => {
    if (!store) return;
    void store.refreshAll(dates[dates.length - 1], true);
    askForDays(store, dates, gate, true);
  };
  return { ...reads, refresh, loading: reads.opening, errors: Object.values(state.errors) };
}
