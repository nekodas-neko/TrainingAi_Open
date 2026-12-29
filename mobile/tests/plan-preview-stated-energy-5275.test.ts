// #5275. The phone's plan screens total a saved food's stated calories, as logging it does.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients';
import { sumIngredients } from '@trainingai/shared/nutrition/scan-totals';
import { logPlanMeal, type PlanLogging } from '../src/features/meal-plans/data/log-plan-meal.ts';
import { heldIngredientsSchema, withWeight } from '../src/features/nutrition/data/estimated-ingredient.ts';
import { ingredientItems, recipeTotals } from '../src/features/nutrition/data/recipes.ts';

const uuid = () => '30000000-0000-4000-8000-000000005275';
const beer = (caloriesPer100g: number) =>
  heldIngredientsSchema.parse([
    {
      name: 'Q5275 lager', weightG: 375, caloriesPer100g, proteinPer100g: 0.4, carbsPer100g: 3.2,
      fatPer100g: 0, statedEnergy: true,
    },
  ]);

describe('a plan meal with a saved beer, on the phone (#5275)', () => {
  it('previews the calories it logs', () => {
    assert.equal(sumIngredients(beer(40)).calories, 150);
    assert.equal(recipeTotals(ingredientItems(beer(40), 1, uuid), []).calories, 150);
  });

  it('keeps them through a changed weight', () => {
    const [ing] = beer(40);
    assert.equal(sumIngredients([withWeight(ing!, 750)]).calories, 300);
  });

  it('keeps energy past pure fat in both', () => {
    assert.equal(sumIngredients(beer(1000)).calories, 3750);
    assert.equal(recipeTotals(ingredientItems(beer(1000), 1, uuid), []).calories, 3750);
  });
});

describe('a hand-typed food past pure fat with no macros, on the phone (#5275)', () => {
  const meal = () =>
    heldIngredientsSchema.parse(
      savedMealToIngredients({
        servings: 1,
        items: [
          {
            quantityMultiplier: 1,
            foodItem: {
              name: 'Q5275 bar', source: 'manual', servingSizeG: 30, calories: 280,
              proteinG: 0, carbsG: 0, fatG: 0,
            },
          },
        ],
      } as never),
    );

  it('previews, logs and copies to My foods the 280 kcal typed', async () => {
    assert.equal(sumIngredients(meal()).calories, 280);

    const written: { calories: number; quantityMultiplier: number }[] = [];
    const n = {
      store: { logFoods: async (foods: typeof written) => void written.push(...foods) },
      timezone: 'Australia/Brisbane',
      view: { mealTypes: [] },
    } as unknown as PlanLogging;
    await logPlanMeal(n, { name: 'Q5275', ingredients: meal() } as never, '2026-12-28', uuid, {
      mealTypeId: uuid(),
    });
    assert.equal(Math.round(written[0]!.calories * written[0]!.quantityMultiplier), 280);

    assert.equal(recipeTotals(ingredientItems(meal(), 1, uuid), []).calories, 280);
  });
});
