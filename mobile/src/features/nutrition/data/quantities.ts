export type QtyUnit = 'serving' | 'g';
import {
  QUANTITY_MULTIPLIER_MAX,
  QUANTITY_MULTIPLIER_MIN,
} from '@trainingai/shared/nutrition/quantity-bounds';
const round2 = (n: number) => Math.round(n * 100) / 100;
// Four places, not two: on a 0.01 grid 14 g of a 1,000 g serving became 10 g (#4319).
const round4 = (n: number) => Math.round(n * 10000) / 10000;
export function qtyFromInput(
  raw: string,
  unit: QtyUnit,
  servingSizeG: number | null | undefined,
): number | null {
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const serving = servingSizeG ?? 0;
  if (unit === 'g' && serving <= 0) return null;
  const qty = Math.min(QUANTITY_MULTIPLIER_MAX, round4(unit === 'g' ? n / serving : n));
  // Below the smallest quantity the store accepts the write is refused, so there is no quantity.
  return qty < QUANTITY_MULTIPLIER_MIN ? null : qty;
}
export function ingredientAmountLabel(
  servingSizeG: number | null | undefined,
  qty: number,
): string {
  const serving = servingSizeG ?? 0;
  if (serving > 0) return `${Math.round(serving * qty)} g`;
  const servings = round2(qty);
  return `${servings} ${servings === 1 ? 'serving' : 'servings'}`;
}
