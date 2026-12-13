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
