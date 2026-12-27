// #5270. A plan meal copied from a saved food logs that food's calories. Made-up foods and figures.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients';
import { sanitiseFoodItemNutrition } from '@trainingai/shared/nutrition/scan-totals';
import { heldIngredientsSchema } from '../src/features/nutrition/data/estimated-ingredient.ts';
import { ingredientItems, recipeTotals } from '../src/features/nutrition/data/recipes.ts';
import { logPlanMeal, type PlanLogging } from '../src/features/meal-plans/data/log-plan-meal.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let counter = 1;
const uuid = () => id(counter++);
const saved = (source: string) =>
  savedMealToIngredients({
    servings: 1,
    items: [
      {
        quantityMultiplier: 1,
        foodItem: {
          name: 'Q5270 lager', source, servingSizeG: 375, calories: 150, proteinG: 1.5, carbsG: 12, fatG: 0,
        },
      },
    ],
  } as never);

async function log(ingredients: unknown) {
  const written: { calories: number; source: string; quantityMultiplier: number }[] = [];
  const n = {
    store: { logFoods: async (foods: typeof written) => void written.push(...foods) },
    timezone: 'Australia/Brisbane',
    view: { mealTypes: [] },
  } as unknown as PlanLogging;
  await logPlanMeal(n, { id: id(900), name: 'Q5270', ingredients } as never, '2026-12-27', uuid, {
    mealTypeId: id(901),
  });
  return written[0];
}

describe('a plan meal filled from a saved beer, on the phone (#5270)', () => {
  it('keeps the origin through the parse of a plan and logs 150 kcal', async () => {
    const food = await log(heldIngredientsSchema.parse(saved('barcode')));
    assert.equal(food.calories * food.quantityMultiplier, 150);
    assert.equal(food.source, 'manual');
    // The server repairs an upload again; it reaches the same figure.
    assert.equal(sanitiseFoodItemNutrition(food as never, food.source).calories, food.calories);
  });

  // 52.3 kcal per 100 g over 31.2 from macros: just past 40% off, and just inside it once rounded to 52.
  it('keeps a food that only the unrounded figure puts past the repair', async () => {
    const soda = (statedEnergy: boolean) => [
      {
        name: 'Q5270 soda', weightG: 375, caloriesPer100g: 52.3, proteinPer100g: 0, carbsPer100g: 7.8,
        fatPer100g: 0, ...(statedEnergy ? { statedEnergy } : {}),
      },
    ];
    const food = await log(soda(true));
    assert.equal(food.source, 'manual');
    assert.equal(food.calories * food.quantityMultiplier, 195);

    const unflagged = await log(soda(false));
    assert.equal(unflagged.source, 'ai');
    assert.equal(unflagged.calories * unflagged.quantityMultiplier, 116.25);
  });

  it('copies to My foods with the same calories', () => {
    const items = ingredientItems(saved('manual'), 1, uuid);
    assert.equal(recipeTotals(items, []).calories, 150);
    assert.equal(items[0].food?.source, 'manual');
  });

  it('a model-made ingredient is still repaired', async () => {
    const food = await log(saved('ai'));
    assert.equal(food.source, 'ai');
    assert.equal(food.calories * food.quantityMultiplier, 52.5);
  });

  it('an ingredient stored before the field, or saved by an older phone, logs as before', async () => {
    const old = saved('barcode').map(({ statedEnergy: _, ...rest }) => rest);
    const food = await log(heldIngredientsSchema.parse(old));
    assert.equal(food.source, 'ai');
    assert.equal(food.calories * food.quantityMultiplier, 52.5);
  });
});
