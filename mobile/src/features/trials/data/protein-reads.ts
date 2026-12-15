import { useMemo } from 'react';
import { useNutritionSelector, useNutritionStore } from '../../nutrition/data/NutritionProvider';
import { proteinReadsFrom } from './protein-store-reads';

/** The same, live: re-read when the nutrition state changes, and a refresh that asks the store for `today`. */
export function useProteinReads(dates: readonly string[]) {
  const state = useNutritionSelector((s) => s);
  const store = useNutritionStore();
  const key = dates.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `dates`
  const reads = useMemo(() => proteinReadsFrom(state, dates), [state, key]);
  const refresh = () => void store?.refreshAll(dates[dates.length - 1], true);
  return { ...reads, refresh };
}
