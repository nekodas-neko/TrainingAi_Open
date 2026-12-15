import { useEffect } from 'react';
import {
  useNutritionSelector,
  useNutritionStore,
  useNutritionView,
} from './NutritionProvider';
import { recordedIntakeOf, type IntakeBalance } from './recorded-intake';
// #4778. Reads the day's memoised view and the pending operations as two selectors, not the whole
// store, so a card using it re-renders only when that day's intake inputs change.
export function useRecordedIntake(date: string, balance: IntakeBalance | null | undefined) {
  const store = useNutritionStore();
  const view = useNutritionView(date);
  const operations = useNutritionSelector((state) => state.operations);
  useEffect(() => {
    void store?.refresh('logs', date);
    void store?.refresh('mealTypes', date);
    void store?.refresh('mealStatuses', date);
  }, [store, date]);
  return recordedIntakeOf({ view, operations }, date, balance);
}
