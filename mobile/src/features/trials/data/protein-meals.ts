import { mean } from '@trainingai/shared/stats';
import { readStored, removeWithCopies } from './damaged';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { parseDecimalInput } from '../../../shared/decimal-input.ts';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/** The week is the last seven local days, today included. */
export const PROTEIN_WEEK_DAYS = 7;

export const PROTEIN_THRESHOLD_KEY = 'trials.protein-threshold.v1';
export const PROTEIN_THRESHOLD_MAX = 200;

export type MealSlot = { id: string; name: string; sortOrder: number };
export type ProteinLog = { mealTypeId: string; proteinG: number };
export type DayLogs = { date: string; logs: readonly ProteinLog[] | null };

/** The dates of the week ending `today`, oldest first. */
export const weekDates = (today: string) =>
  Array.from({ length: PROTEIN_WEEK_DAYS }, (_, i) => shiftDateStr(today, i - (PROTEIN_WEEK_DAYS - 1)));

/**
 * A typed threshold in grams: a plain number that rounds to a whole number from 1 to 200, else null. The
 * range is checked after rounding, so 200.4 is 200 and 0.4 is 0 (refused).
 */
export function parseThreshold(text: string): number | null {
  const value = parseDecimalInput(text);
  if (value === null) return null;
  const grams = Math.round(value);
  return grams >= 1 && grams <= PROTEIN_THRESHOLD_MAX ? grams : null;
}

export type SlotRow = {
  id: string;
  name: string;
  /** Protein in grams: today's total in the slot, or the week's average over the days the slot was logged. */
  grams: number;
  /** Days of the week with something logged in the slot. */
  days: number;
};

export type ProteinView = {
  today: SlotRow[];
  week: SlotRow[];
  /** Meals logged today, and how many of them reached the threshold; null while no threshold is set. */
  todayReached: { reached: number; meals: number } | null;
  /** The same over every logged meal of the week. */
  weekReached: { reached: number; meals: number } | null;
  /** Days of the week whose read failed or is not yet in; the week then covers fewer days. */
  missingDays: number;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Protein per meal slot, from the food logs already read. A slot is one of the person's meal types, in
 * their order; a meal is a slot with something logged in it on a day, and it reaches the threshold when its
 * protein is at or above it. Slots with nothing logged are left out. Logs for a meal type the person has
 * since removed are left out as well, since no slot names them.
 */
export function proteinView(
  slots: readonly MealSlot[],
  days: readonly DayLogs[],
  today: string,
  threshold: number | null,
): ProteinView {
  const order = [...slots].sort((a, b) => a.sortOrder - b.sortOrder);
  const perDay = days.map((day) => {
    const grams = new Map<string, number>();
    for (const log of day.logs ?? []) {
      if (!Number.isFinite(log.proteinG)) continue;
      grams.set(log.mealTypeId, (grams.get(log.mealTypeId) ?? 0) + log.proteinG);
    }
    return { date: day.date, known: day.logs !== null, grams };
  });
  const known = perDay.filter((day) => day.known);
  const todayDay = known.find((day) => day.date === today);
  const today_: SlotRow[] = [];
  const week: SlotRow[] = [];
  let weekMeals = 0;
  let weekReached = 0;
  for (const slot of order) {
    const mine = known.flatMap((day) => (day.grams.has(slot.id) ? [day.grams.get(slot.id) as number] : []));
    if (mine.length > 0) {
      week.push({ id: slot.id, name: slot.name, grams: round1(mean(mine) as number), days: mine.length });
      weekMeals += mine.length;
      if (threshold !== null) weekReached += mine.filter((g) => g >= threshold).length;
    }
    const t = todayDay?.grams.get(slot.id);
    if (t !== undefined) today_.push({ id: slot.id, name: slot.name, grams: round1(t), days: 1 });
  }
  return {
    today: today_,
    week,
    todayReached: threshold === null ? null : { reached: today_.filter((r) => r.grams >= threshold).length, meals: today_.length },
    weekReached: threshold === null ? null : { reached: weekReached, meals: weekMeals },
    missingDays: perDay.length - known.length,
  };
}

/** True when the meal reached the person's amount; with no amount set, nothing has "reached". */
export const reachedAmount = (grams: number, threshold: number | null) => threshold !== null && grams >= threshold;

/** A row's figure in words, with "reached" said as text so colour is not the only sign. */
export function mealRowText(row: { grams: number; days?: number }, threshold: number | null): string {
  const figure = row.days === undefined ? `${row.grams} g` : `${row.grams} g · ${row.days} ${row.days === 1 ? 'day' : 'days'}`;
  return reachedAmount(row.grams, threshold) ? `${figure} · reached` : figure;
}

/** "3 of 4 meals reached 30 g", or that nothing was logged. */
export function reachedText(reached: { reached: number; meals: number } | null, threshold: number | null): string | null {
  if (!reached || threshold === null) return null;
  if (reached.meals === 0) return 'No meals logged.';
  return `${reached.reached} of ${reached.meals} ${reached.meals === 1 ? 'meal' : 'meals'} reached ${threshold} g`;
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readThreshold(storage: ScopedStorage): Promise<number | null> {
  // Plain text, not JSON: text that is not a whole number of grams in range is damaged, kept, and never replaced (#4828).
  return readStored(storage, PROTEIN_THRESHOLD_KEY, (raw) => parseThreshold(raw ?? ''), (raw) => parseThreshold(raw) !== null, (v) => (v === null ? '' : String(v)));
}

/** A threshold of null clears it. Kept on this phone only. */
export async function saveThreshold(storage: ScopedStorage, grams: number | null) {
  if (grams === null) await removeWithCopies(storage, PROTEIN_THRESHOLD_KEY);
  else await storage.set(PROTEIN_THRESHOLD_KEY, String(grams));
}

/** What the status icon says when some of the seven days could not be read, or null when all were (#4824). */
export const proteinStatusError = (view: { missingDays: number } | null, todayRead: boolean): string | null =>
  !view ? null : view.missingDays > 0 || !todayRead ? 'Some days could not be read' : null;

/** The three retries on the screen say what they ask for again, so they are not three identical buttons. */
export const PROTEIN_RETRY = { meals: 'Retry meals', today: 'Retry today', days: 'Retry missing days' } as const;
