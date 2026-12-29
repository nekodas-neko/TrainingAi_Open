import { failureLine } from '../../../core/sync/clock.ts';
import { sanitiseFoodItemNutrition, sourceEveryServerKeeps } from '@trainingai/shared/nutrition/scan-totals';
import { FoodItemPushSchema, foodSchema, type Food } from './models.ts';
import { z } from 'zod';
import type { FormWords } from '../../../core/validation/refused.ts';

/** What a refused recipe save says (#5324). A `name` can be the recipe's or an ingredient's. */
export const MEAL_WORDS: FormWords = {
  name: { label: 'a name', missing: 'Give the recipe and every ingredient a name.' },
  servings: { label: 'the number of servings' },
  'items.*.quantityMultiplier': { label: 'an ingredient amount', sentence: 'Check the ingredient amounts.' },
};
export function foodValidationMessage(error: z.ZodError): string {
  const field = error.issues[0]?.path[0];
  const labels: Record<string, string> = {
    name: 'a food name',
    servingSizeG: 'a serving size greater than zero',
    calories: 'a valid calorie amount (kcal)',
    proteinG: 'a valid protein amount (g)',
    carbsG: 'a valid carbohydrate amount (g)',
    fatG: 'a valid fat amount (g)',
    fiberG: 'a valid fibre amount (g)',
    sugarG: 'a valid sugar amount (g)',
    sodiumMg: 'a valid sodium amount (mg)',
    satFatG: 'a valid saturated fat amount (g)',
  };
  return typeof field === 'string' && labels[field]
    ? `Enter ${labels[field]}.`
    : 'Check the food details and amounts.';
}
export type FoodEntry = Pick<
  Food,
  | 'name'
  | 'brand'
  | 'servingSizeG'
  | 'calories'
  | 'proteinG'
  | 'carbsG'
  | 'fatG'
  | 'fiberG'
  | 'sugarG'
  | 'sodiumMg'
  | 'satFatG'
  | 'source'
  | 'barcode'
  | 'imageDataUri'
> & { id?: string; quantityMultiplier: number };
export function normaliseFood(input: FoodEntry, id: string) {
  const { quantityMultiplier: _quantityMultiplier, ...food } = input;
  // #2876: the server's rule, shared. A hand-entered food keeps its values; a scan gets the repair.
  const repaired = sanitiseFoodItemNutrition(
    {
      name: food.name,
      servingSizeG: food.servingSizeG,
      calories: food.calories,
      proteinG: food.proteinG,
      carbsG: food.carbsG,
      fatG: food.fatG,
      fiberG: food.fiberG ?? undefined,
      sugarG: food.sugarG ?? undefined,
      sodiumMg: food.sodiumMg ?? undefined,
      satFatG: food.satFatG ?? undefined,
    },
    food.source,
  );
  return FoodItemPushSchema.parse({
    ...food,
    id,
    brand: food.brand ?? undefined,
    barcode: food.barcode ?? undefined,
    ...repaired,
    source: sourceEveryServerKeeps(repaired, food.source),
  });
}

// What a failed save shows, never the schema's issue list. A schema failure at a food site
// (`{ food: true }`) reads through foodValidationMessage; anywhere else it is the site's own
// fallback sentence, since "Enter a food name." means nothing on a goal or a meal plan. Any other
// error keeps its own message.
export function saveErrorMessage(
  cause: unknown,
  fallback: string,
  options: { food?: boolean } = {},
): string {
  if (cause instanceof z.ZodError) return options.food ? foodValidationMessage(cause) : fallback;
  return failureLine(cause, cause instanceof Error && cause.message ? cause.message : fallback);
}

/**
 * A food as the store keeps it: the server's rules (`normaliseFood`) and then the stored shape. The
 * one check every write of a hand-made or copied food makes; it throws on a food past the caps.
 */
export function validFood(input: FoodEntry, id: string) {
  const valid = normaliseFood(input, id);
  return { valid, snapshot: foodSchema.parse({ source: 'manual', ...valid }) };
}
