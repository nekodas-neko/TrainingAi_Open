import { NutritionIngredientSchema } from '@trainingai/shared/validators/nutrition-ingredient';
import { z } from 'zod';

/**
 * An ingredient as the phone holds it. `estimated` (#3749) says its per-100 g numbers are the model's
 * guess, `statedEnergy` (#5270) that they are a saved food's own; the shared schema is also what the
 * model is asked to fill, so they are added here. Without this the phone's own parses drop the marks.
 */
export const heldIngredientsSchema = z
  .array(NutritionIngredientSchema.extend({
    estimated: z.boolean().optional(),
    statedEnergy: z.boolean().optional(),
  }))
  .max(40);

/** The ingredient at a weight the person set. A changed figure is theirs, so the mark goes (#3999). */
export function withWeight<T extends { weightG: number; estimated?: boolean }>(item: T, weightG: number): T {
  if (weightG === item.weightG) return item;
  const next = { ...item, weightG };
  delete next.estimated;
  return next;
}
