export type QtyUnit = 'serving' | 'g';
import { parseDecimalInput } from '../../../shared/decimal-input';
import {
  QUANTITY_MULTIPLIER_MAX,
  QUANTITY_MULTIPLIER_MIN,
  quantityMultiplierInRange,
} from '@trainingai/shared/nutrition/quantity-bounds';
const round2 = (n: number) => Math.round(n * 100) / 100;
// Four places, not two: on a 0.01 grid 14 g of a 1,000 g serving became 10 g (#4319).
const round4 = (n: number) => Math.round(n * 10000) / 10000;
export function qtyFromInput(
  raw: string,
  unit: QtyUnit,
  servingSizeG: number | null | undefined,
): number | null {
  const n = parseDecimalInput(raw);
  if (n == null || n <= 0) return null;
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

// The box shows what was typed. The quantity follows only once the text is a finished amount in range,
// so "0", "0." and "" on the way to "0.5" leave the last quantity standing instead of snapping back (#4336).
export function applyTypedQuantity(
  raw: string,
  unit: QtyUnit,
  servingSizeG: number | null | undefined,
  current: number,
): { text: string; quantity: number } {
  return { text: raw, quantity: qtyFromInput(raw, unit, servingSizeG) ?? current };
}

// What a quantity box shows: the typed text while the quantity and unit are still the ones that text
// produced, otherwise the stored amount. A unit switch changes the unit but not the quantity, so the
// unit is part of the test (otherwise "2" typed in Servings would stay in the Grams box).
export type TypedQuantity = { text: string; quantity: number; unit: QtyUnit };
export function quantityBoxText(
  typed: TypedQuantity | null,
  quantity: number,
  unit: QtyUnit,
  shown: string,
): string {
  return typed && typed.quantity === quantity && typed.unit === unit ? typed.text : shown;
}

// The amount typed into the edit-serving sheet, judged before the write so a refusal is one sentence
// in that sheet instead of the store's validation error in a second one.
export function editedServings(
  raw: string,
): { quantity: number; error: null } | { quantity: null; error: string } {
  const n = parseDecimalInput(raw);
  if (n !== null && quantityMultiplierInRange(n)) return { quantity: n, error: null };
  return {
    quantity: null,
    error: `Enter an amount of servings between ${QUANTITY_MULTIPLIER_MIN} and ${QUANTITY_MULTIPLIER_MAX}.`,
  };
}
