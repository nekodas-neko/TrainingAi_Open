import { repFactor } from '@trainingai/shared/1rm';
import { plannedLoad, mroundStepUp, barIsCapped } from '@trainingai/shared/workout/load-rounding';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { PLATE_PAIRS_LB, plateBreakdown } from '@trainingai/shared/workout/plate-loading';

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

/** A typed weight or one-rep max: a positive number up to 1000, else null. A comma counts as a point. */
export function parseEntered(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 && value <= MAX_ENTERED ? value : null;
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

/** "2 × 25 + 10", or "no plates" for the empty bar. */
export function platesLine(load: PlateLoad): string {
  if (load.perSide.length === 0) return 'No plates, the bar alone';
  return load.perSide.map((p) => (p.count > 1 ? `${p.count} × ${p.plate}` : String(p.plate))).join(' + ');
}

export const REP_RANGE = [3, 4, 5, 6, 7, 8, 9, 10] as const;

export type PercentRow = { reps: number; percent: number; weight: number };

/**
 * Percent of a one-rep max for each of 3 to 10 reps, and the load that is, rounded up to a loadable step
 * (2.5 kg, or 2.5 lb) as every prescription in the app is. The percent is the inverse of the app's own
 * rep factor (`repFactor`, the one `calc1RM` uses), so this table agrees with the estimates it came from.
 */
export function percentTable(oneRm: number, unit: PlateUnit): { rows: PercentRow[]; capped: boolean } {
  const kg = unit === 'kg' ? oneRm : lbsToKg(oneRm);
  let capped = false;
  const rows = REP_RANGE.map((reps) => {
    const share = 1 / repFactor(reps);
    const rawKg = kg * share;
    if (barIsCapped(rawKg)) capped = true;
    const weight = unit === 'kg' ? mroundStepUp(rawKg, 2.5) : plannedLoad(rawKg, 'lb').value;
    return { reps, percent: Math.round(share * 100), weight };
  });
  return { rows, capped };
}
