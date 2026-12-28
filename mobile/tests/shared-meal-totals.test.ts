// #5261 review. A friend's label shows, logs and saves one total. Made-up figures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withWeight } from '../src/features/nutrition/data/estimated-ingredient.ts';
import { normaliseFood } from '../src/features/nutrition/data/food-values.ts';
import { portionRefine } from '../src/features/nutrition/data/portion-refine.ts';
import { draftTotals, ingredientItems, sharedMealDraft } from '../src/features/nutrition/data/recipes.ts';
import { ingredientEntries } from '../src/features/nutrition/data/scan-response.ts';
import type { NutritionIngredient } from '@trainingai/shared/types/nutrition';

const meal = {
  name: 'Made-up supper',
  servings: 1,
  rolled: 0,
  ingredients: [
    { name: 'Made-up lager', weightG: 750, calories: 300, proteinG: 3, carbsG: 24, fatG: 0 },
    { name: 'Made-up nuts', weightG: 15, calories: 90, proteinG: 3, carbsG: 3, fatG: 7.5 },
    { name: 'Made-up crackers', weightG: 40, calories: 180, proteinG: 4, carbsG: 28, fatG: 6 },
  ],
};
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const logged = (ingredients: NutritionIngredient[], source: string) =>
  ingredientEntries(ingredients, 1, source).reduce(
    (sum, entry, i) => sum + normaliseFood({ ...entry, quantityMultiplier: 1 }, id(i + 1)).calories!,
    0,
  );
const saved = (ingredients: NutritionIngredient[]) => {
  let n = 100;
  return Math.round(
    ingredientItems(ingredients, 1, () => id(n++), 'manual').reduce(
      (sum, item) => sum + item.food!.calories * item.quantityMultiplier,
      0,
    ),
  );
};

test('the shown, logged and saved totals are one figure', () => {
  const draft = sharedMealDraft(meal);
  assert.equal(draft.totals.calories, 570);
  assert.equal(logged(draft.ingredients, draft.scanSource), 570);
  assert.equal(saved(draft.ingredients), 570);
});

test('they still agree after a weight changes, on the stepper and on a typed portion', () => {
  const draft = sharedMealDraft(meal);
  const lighter = draft.ingredients.map((item, i) => (i === 0 ? withWeight(item, 375) : item));
  assert.equal(draftTotals(draft.scanSource, lighter).calories, 420);
  assert.equal(logged(lighter, draft.scanSource), 420);
  assert.equal(saved(lighter), 420);
  const halved = portionRefine(
    'it was 400 g',
    { servingSizeG: '805', calories: '570' },
    draft.ingredients,
    (resized) => draftTotals(draft.scanSource, resized),
  )!;
  assert.equal(Number(halved.fields.calories), logged(halved.ingredients, draft.scanSource));
});
