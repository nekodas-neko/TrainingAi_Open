// #5275. The phone's plan screens total a saved food's stated calories, as logging it does.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sumIngredients } from '@trainingai/shared/nutrition/scan-totals';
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

  it('refuses energy past pure fat in both', () => {
    assert.equal(sumIngredients(beer(1000)).calories, 53);
    assert.equal(recipeTotals(ingredientItems(beer(1000), 1, uuid), []).calories, 53);
  });
});
