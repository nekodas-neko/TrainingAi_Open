import { repFactor } from '@trainingai/shared/1rm';
import { PLATE_PAIRS_LB, plateBreakdown } from '@trainingai/shared/workout/plate-loading';

import { parseDecimalInput } from '../../../shared/decimal-input';

export type PlateUnit = 'kg' | 'lb';

/**
 * The app keeps no plate set of its own: the set card's plate line assumes a 20 kg bar and the common
 * kilogram plates. This trial uses the same kilogram set (`plateBreakdown`'s default) and the common
 * pound set, and says on screen that it is a default.
 */
export const PLATE_SET_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
export const PLATE_SETS: Record<PlateUnit, { plates: readonly number[]; bars: readonly number[] }> = {
  kg: { plates: PLATE_SET_KG, bars: [20, 15] },
  lb: { plates: PLATE_PAIRS_LB, bars: [45, 35] },
};
export const PLATES_DEFAULT_NOTE =
  'The plate set is a common default, not something saved in the app. Kilograms: 25, 20, 15, 10, 5, 2.5 and 1.25 on a 20 kg bar. Pounds: 45, 35, 25, 10, 5 and 2.5 on a 45 lb bar.';

export const MAX_ENTERED = 1000;

/** A typed weight or one-rep max: a number above 0 and up to 1000, else null. A comma counts as a point. */
export function parseEntered(text: string): number | null {
  const value = parseDecimalInput(text);
  return value !== null && value > 0 && value <= MAX_ENTERED ? value : null;
}

/** The loads a pair of plates can change by: 2.5 kg (two 1.25 plates), 5 lb (two 2.5 lb plates). */
export const LOAD_STEP: Record<PlateUnit, number> = { kg: 2.5, lb: 5 };

/**
 * The weighted lifts among the personal records, highest estimate first. A bodyweight record's
 * `estimated1rm` is a 100-relative index, not a weight, so it is never offered as a one-rep max; a record
 * whose exercise is not in the library (type unknown) is left out too.
 */
export function weightedRecords<T extends { exerciseId?: string | null; exerciseName: string; estimated1rm: number }>(
  records: readonly T[],
  library: readonly { id?: string; name: string; exerciseType: string }[],
  limit: number,
): T[] {
  const weighted = library.filter((e) => e.exerciseType === 'weighted');
  const weightedNames = new Set(weighted.map((e) => e.name));
  const weightedIds = new Set(weighted.flatMap((e) => (e.id ? [e.id] : [])));
  // A record names its exercise by id when the server sent one (two library entries can share a name,
  // and a renamed exercise keeps its records); the name is the fallback for an answer without ids.
  const isWeighted = (record: T) => (record.exerciseId ? weightedIds.has(record.exerciseId) : weightedNames.has(record.exerciseName));
  return records
    .filter((record) => record.estimated1rm > 0 && isWeighted(record))
    .sort((a, b) => b.estimated1rm - a.estimated1rm)
    .slice(0, limit);
}

const trim = (value: number) => String(Math.round(value * 100) / 100);
export const weightText = (value: number, unit: PlateUnit) => `${trim(value)} ${unit}`;

export type PlateLoad = {
  /** Plates on each side as [weight, count], heaviest first. */
  perSide: { plate: number; count: number }[];
  achieved: number;
  exact: boolean;
};

/** The plates on each side for a target in `unit`, on a bar of `bar` in the same unit. Null below the empty bar. */
export function plateLoad(target: number, unit: PlateUnit, bar: number): PlateLoad | null {
  const result = plateBreakdown(target, bar, PLATE_SETS[unit].plates, true);
  if (!result) return null;
  const perSide: PlateLoad['perSide'] = [];
  for (const plate of result.perSide) {
    const last = perSide[perSide.length - 1];
    if (last && last.plate === plate) last.count += 1;
    else perSide.push({ plate, count: 1 });
  }
  return { perSide, achieved: result.achievableKg, exact: result.exact };
}

/** "2 × 25 kg + 10 kg", with the unit on every plate so it is spoken whole; "No plates" for the empty bar. */
export function platesLine(load: PlateLoad, unit: PlateUnit): string {
  if (load.perSide.length === 0) return 'No plates, the bar alone';
  return load.perSide
    .map((p) => (p.count > 1 ? `${p.count} × ${p.plate} ${unit}` : `${p.plate} ${unit}`))
    .join(' + ');
}

/**
 * The unit to open on: the one most of the person's top lifts are logged in (the app keeps a unit per
 * lift, no single setting). A tie, or no lift yet, is kilograms.
 */
export function defaultPlateUnit(lifts: readonly { exerciseName: string }[], unitOf: (name: string) => PlateUnit): PlateUnit {
  const pounds = lifts.filter((lift) => unitOf(lift.exerciseName) === 'lb').length;
  return pounds * 2 > lifts.length ? 'lb' : 'kg';
}

export const REP_RANGE = [3, 4, 5, 6, 7, 8, 9, 10] as const;

export type PercentRow = { reps: number; percent: number; weight: number };

/**
 * Percent of a one-rep max for each of 3 to 10 reps, and the load that is, rounded up to a step a pair of
 * plates can make (2.5 kg, 5 lb) so every row can be built by the loader above. The percent is the inverse
 * of the app's own rep factor (`repFactor`, the one `calc1RM` uses), so this table agrees with the estimates
 * it came from. It is arithmetic on what is typed: no bar cap.
 */
export function percentTable(oneRm: number, unit: PlateUnit): { rows: PercentRow[] } {
  const step = LOAD_STEP[unit];
  const rows = REP_RANGE.map((reps) => {
    const share = 1 / repFactor(reps);
    // The epsilon keeps an exact step from reading as a hair over and jumping to the next one.
    const weight = Math.ceil((oneRm * share) / step - 1e-9) * step;
    return { reps, percent: Math.round(share * 100), weight };
  });
  return { rows };
}

/**
 * Whether the estimates a calculator offers could not be read: either the records or the library read failed
 * and has nothing to show (#4824). The calculator itself still works, but the missing picks should not be silent.
 */
export const estimatesUnreadable = (
  records: { error: unknown; data: unknown },
  library: { error: unknown; data: unknown },
): boolean => (!!records.error && !records.data) || (!!library.error && !library.data);

export const ESTIMATES_UNREADABLE_NOTE = 'Your records could not be loaded, so there are no estimates to pick from.';
