const BAR_WEIGHT_KG = 20;
const PLATE_PAIRS_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
/** The common pound set, for a loader that works in pounds. */
export const PLATE_PAIRS_LB = [45, 35, 25, 10, 5, 2.5] as const;
export interface PlateBreakdown {
  perSide: number[];    // plates on each side, heaviest first
  achievableKg: number; // bar + 2 × sum(perSide); equals the target when exact
  exact: boolean;
}

// Greedy per-side breakdown. Returns null when the target is below the empty bar.
// Weights are 1.25 kg multiples but the per-side value can land on a 0.625 step,
// so a breakdown may be inexact — achievableKg is then the closest load below.
// The default set and bar are kilograms; a caller in pounds passes its own bar and plate list, and the
// result (and `target`) are then in that unit.
export function plateBreakdown(
  targetKg: number,
  barKg: number = BAR_WEIGHT_KG,
  plates: readonly number[] = PLATE_PAIRS_KG,
  // A plate may be used more than once per side (a loader for a heavy bar). Off, one of each, as the set card shows.
  repeat = false,
): PlateBreakdown | null {
  if (targetKg < barKg) return null;
  let remaining = (targetKg - barKg) / 2;
  const perSide: number[] = [];
  for (const plate of plates) {
    while (remaining >= plate - 1e-9) {
      perSide.push(plate);
      remaining -= plate;
      if (!repeat) break;
    }
  }
  const achievableKg = barKg + 2 * perSide.reduce((sum, p) => sum + p, 0);
  return { perSide, achievableKg, exact: Math.abs(achievableKg - targetKg) < 1e-9 };
}

export type PlateUnit = 'kg' | 'lb';

/** The common plate sets and the bars they usually go with, per unit. The app stores neither: the first bar is the default. */
export const PLATE_SET_KG = PLATE_PAIRS_KG;
export const PLATE_SETS: Record<PlateUnit, { plates: readonly number[]; bars: readonly number[] }> = {
  kg: { plates: PLATE_SET_KG, bars: [20, 15] },
  lb: { plates: PLATE_PAIRS_LB, bars: [45, 35] },
};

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
