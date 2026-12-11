// The range a food log's (or saved-meal ingredient's) `quantityMultiplier` may take. The web routes,
// the sync push (`pushMutations`) and the saved-meal validator all refuse a value outside it, and the
// look-alike merge (`food-merge.ts`) must not write one, since a log stored out of range is dead-lettered
// by the push the next time a device edits it.
export const QUANTITY_MULTIPLIER_MIN = 0.01
export const QUANTITY_MULTIPLIER_MAX = 100

export const quantityMultiplierInRange = (q: unknown): q is number =>
  typeof q === 'number' && q >= QUANTITY_MULTIPLIER_MIN && q <= QUANTITY_MULTIPLIER_MAX

/**
 * #4319. Whether an ingredient of `weightG` is at least the smallest quantity the write accepts when
 * logged against a serving of `servingG`. A pinch of salt at 0.4 g on a 100 g serving is 0.004
 * servings: it rounded to 0 and the write refused it, which used to take the whole meal with it.
 */
export function ingredientIsLoggable(weightG: number, servingG = 100): boolean {
  const q = weightG / servingG
  // The 1e-9 keeps an exact minimum (1 g of 100 g) from failing on float error.
  return servingG > 0 && Number.isFinite(q) && q + 1e-9 >= QUANTITY_MULTIPLIER_MIN && q <= QUANTITY_MULTIPLIER_MAX
}

/**
 * Splits a meal's ingredients into those that can be logged and those too small to be. The caller
 * logs `kept` and reports `dropped` (by name), rather than failing the batch for one pinch of salt.
 */
export function splitLoggableIngredients<T extends { name: string; weightG: number }>(
  ingredients: readonly T[],
  servingG = 100,
): { kept: T[]; dropped: string[] } {
  const kept: T[] = []
  const dropped: string[] = []
  for (const ing of ingredients) {
    if (ingredientIsLoggable(ing.weightG, servingG)) kept.push(ing)
    else dropped.push(ing.name)
  }
  return { kept, dropped }
}
