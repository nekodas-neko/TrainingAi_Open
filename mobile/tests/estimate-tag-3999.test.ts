import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { planMealSchema, scanSchema } from '../src/features/nutrition/data/models.ts';
import { heldIngredientsSchema, withWeight } from '../src/features/nutrition/data/estimated-ingredient.ts';
import { scanRecipe } from '../src/features/nutrition/data/recipes.ts';

// #3999: an ingredient whose numbers are the model's guess says "estimate"; the others say nothing.
const made = (name: string, estimated?: boolean) => ({
  name, weightG: 100, caloriesPer100g: 120, proteinPer100g: 3, carbsPer100g: 20, fatPer100g: 2,
  ...(estimated === undefined ? {} : { estimated }),
});

test('the phone keeps the mark when it reads a scan, a plan meal and a saved draft', () => {
  const ingredients = [made('Made-up sauce', true), made('Rice')];
  const scan = scanSchema.parse({
    name: 'Made-up bowl', servingSizeG: 200, calories: 240, proteinG: 6, carbsG: 40, fatG: 4, ingredients,
  });
  assert.deepEqual(scan.ingredients!.map((i) => i.estimated), [true, undefined]);
  const meal = planMealSchema.parse({
    position: 0, name: 'Made-up bowl', targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1, ingredients,
  });
  assert.equal(meal.ingredients[0].estimated, true);
  assert.equal(heldIngredientsSchema.parse(ingredients)[0].estimated, true);
  assert.deepEqual(scanRecipe(scan, 1, () => crypto.randomUUID()).items.map((i) => i.estimated), [true, undefined]);
});

test('the mark goes when the person changes the weight, and only then', () => {
  const item = made('Made-up sauce', true);
  assert.equal(withWeight(item, 100), item);
  assert.deepEqual(withWeight(item, 80), { ...made('Made-up sauce'), weightG: 80 });
});

const nameFile = here('../../src/features/nutrition/components/IngredientName.tsx');
const dom = await loadDom([
  { from: nameFile, to: here('./ingredient-name-stubs-3999.ts'), specifiers: ['../../../shared/ui'] },
]);
const { IngredientName } = await import(nameFile);
after(async () => dom.act(async () => dom.root.render(null)));
const show = async (estimated?: boolean) =>
  dom.act(async () =>
    dom.root.render(dom.h(IngredientName, { text: 'Made-up sauce · 30 g', estimated, variant: 'caption' })),
  );

test('the tag stands beside the name and is spoken with it; other ingredients have none', async () => {
  await show(true);
  assert.equal(document.querySelector('b')!.textContent, 'estimate');
  assert.equal(document.querySelector('[aria-label]')!.getAttribute('aria-label'), 'Made-up sauce · 30 g, estimate');
  await show();
  assert.equal(document.querySelector('b'), null);
  assert.equal(document.getElementById('root')!.textContent, 'Made-up sauce · 30 g');
});

test('every place that lists a scanned or planned meal’s ingredients uses it', () => {
  const read = (path: string) => readFileSync(new URL(`../src/features/${path}`, import.meta.url), 'utf8');
  for (const file of [
    'nutrition/components/FoodLogger.tsx', 'nutrition/components/RecipesSheet.tsx',
    'meal-plans/components/PlanMeals.tsx', 'meal-plans/components/MealPlansSheet.tsx',
  ])
    assert.match(read(file), /<IngredientName\b/, file);
});
