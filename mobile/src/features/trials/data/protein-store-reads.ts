import type { TrialGate } from './trial-state';
import { nutritionView, type NutritionState } from '../../nutrition/data/NutritionStore';
import type { DayLogs, MealSlot } from './protein-meals';

/**
 * The meal types and the seven days of food logs Protein by meal needs, read from what the phone already
 * holds (#4792): the same view the Nutrition tab shows, including meals logged here and not yet uploaded.
 * No request, so it paints at once and works offline. A day is `null` (not read) only when this phone has
 * neither downloaded it nor logged anything on it, which the screen already names.
 */
export function proteinReadsFrom(state: NutritionState, dates: readonly string[]) {
  const mealTypes: MealSlot[] | null = state.loaded.includes('mealTypes') || state.data.mealTypes.length > 0
    ? state.data.mealTypes.map(({ id, name, sortOrder }) => ({ id, name, sortOrder }))
    : null;
  const days: DayLogs[] = dates.map((date) => {
    const held = state.loaded.includes('logs:' + date) || state.data.days[date] !== undefined;
    const logs = nutritionView(state, date).logs.map((log) => ({ mealTypeId: log.mealTypeId, proteinG: log.proteinG }));
    return { date, logs: held || logs.length > 0 ? logs : null };
  });
  return { mealTypes, days };
}

type DayAsker = { refresh(kind: 'logs', date: string, manual?: boolean): Promise<unknown> };

/** Asks the store for each day while the Trial is on; nothing while it is off. Returns the days asked. */
export function askForDays(store: DayAsker | null | undefined, dates: readonly string[], gate: TrialGate, manual = false): string[] {
  if (gate !== 'on' || !store) return [];
  for (const date of dates) void store.refresh('logs', date, manual);
  return [...dates];
}
