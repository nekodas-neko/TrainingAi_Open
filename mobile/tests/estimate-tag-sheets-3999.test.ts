import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #3999: each sheet hands the mark to the ingredient's line, and drops it only when that
// ingredient's own figure is changed. A whole portion keeps it.
const stubs = here('./ingredient-sheets-stubs-3999.ts');
const provided = new Set(Object.keys(await import(stubs)));
/** Every import of the file whose names the stubs provide, plus the native and provider modules. */
function redirect(path: string) {
  const from = here(`../../src/features/${path}`);
  const specifiers = [...readFileSync(new URL(from), 'utf8').matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)'/gm)]
    .filter(([, list]) => {
      const wanted = list.split(',').map((n) => n.trim().split(' as ')[0]).filter((n) => n && n !== 'type');
      return wanted.every((n) => provided.has(n));
    })
    .map((m) => m[2]);
  return { from, to: stubs, specifiers };
}
const files = {
  logger: 'nutrition/components/FoodLogger.tsx',
  recipes: 'nutrition/components/RecipesSheet.tsx',
  plans: 'meal-plans/components/MealPlansSheet.tsx',
  planCard: 'meal-plans/components/PlanMeals.tsx',
};
const dom = await loadDom(Object.values(files).map(redirect));
const { steppers, names, world } = await import('./fixtures/ingredient-sheets-stubs-3999.ts');
const load = async (path: string) => import(here(`../../src/features/${path}`));
const { FoodLogger } = await load(files.logger);
const { RecipesSheet } = await load(files.recipes);
const { MealPlansSheet } = await load(files.plans);
const { ActiveMealPlan } = await load(files.planCard);
after(async () => dom.act(async () => dom.root.render(null)));

const made = (name: string) => ({
  name, weightG: 100, caloriesPer100g: 120, proteinPer100g: 3, carbsPer100g: 20, fatPer100g: 2, estimated: true,
});
const meal = {
  id: 'm1', position: 0, name: 'Made-up bowl', targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1,
  ingredients: [made('Made-up sauce')],
};
const variant = { dayType: 'all', targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1, meals: [meal] };
const plan = {
  id: 'p1', name: 'Made-up plan', mealsPerDay: 1, targetCalories: 1, stores: [], excludedFoods: [], trainingTime: null,
  variants: [variant], lastReviewedAt: new Date().toISOString(),
};

let drawn = 0;
async function draw(component: unknown, props: object) {
  steppers.clear();
  names.clear();
  await dom.act(async () =>
    dom.root.render(dom.h('div', { key: drawn++ }, dom.h(component, { onClose: () => {}, ...props }))),
  );
}
const change = (label: string, handler: 'onChange' | 'onValue' | 'onQuantity', value: unknown) =>
  dom.act(async () => steppers.get(label)![handler](value));

test('Log Food: the review lists the mark, and new grams drop it', async () => {
  world.preset = { step: 'review', ingredients: [made('Made-up sauce')] };
  await draw(FoodLogger, { date: '2026-10-11', onRecipes: () => {} });
  assert.equal(names.get('Made-up sauce'), true);
  await change('Made-up sauce grams', 'onChange', '100');
  assert.equal(names.get('Made-up sauce'), true, 'the same weight is no change');
  await change('Made-up sauce grams', 'onChange', '80');
  assert.equal(world.draft.ingredients[0].weightG, 80);
  assert.equal(names.get('Made-up sauce'), undefined);
});

test('a saved meal: more portions keep the mark, a new amount of that ingredient drops it', async () => {
  const food = { id: 'f1', name: 'Made-up sauce', servingSizeG: 100, calories: 120, proteinG: 3, carbsG: 20, fatG: 2 };
  world.preset = {
    name: 'Made-up bowl',
    items: [{ foodItemId: 'f1', food, quantityMultiplier: 1, estimated: true }],
  };
  world.plans = { id: 's1', name: 'Made-up bowl', servings: 1, mealTypeIds: [], items: [] };
  await draw(RecipesSheet, { date: '2026-10-11', onLog: async () => {} });
  await dom.click('open saved meal');
  await dom.click('Edit meal');
  assert.equal(names.get('Made-up sauce'), true);
  await change('Portions this recipe makes', 'onChange', '3');
  assert.equal(names.get('Made-up sauce'), true);
  await change('Made-up sauce grams', 'onQuantity', 1);
  assert.equal(world.draft.items[0].estimated, true, 'the same amount is no change');
  await change('Made-up sauce grams', 'onQuantity', 2);
  assert.equal(names.get('Made-up sauce'), undefined);
});

test('a plan being built: the list has the mark, and new grams drop it', async () => {
  world.preset = {
    step: 6,
    restrictionsLoaded: true,
    draft: {
      planName: 'Made-up plan', allergies: [], droppedPins: [], macrosAdjusted: false,
      targetCalories: 1, targetCarbsG: 1, variants: [variant],
    },
  };
  world.plans = { plans: [], activePlanId: null };
  await draw(MealPlansSheet, { startSetup: true });
  assert.equal(names.get('Made-up sauce · 100 g'), true);
  await change('Made-up sauce (g)', 'onValue', 80);
  assert.equal(names.get('Made-up sauce · 80 g'), undefined);
  assert.equal(world.draft.draft.variants[0].meals[0].ingredients[0].estimated, undefined);
});

test('a saved plan meal: its editor marks the estimate, and new grams drop it', async () => {
  world.preset = {};
  world.plans = { plans: [plan], activePlanId: 'p1' };
  await draw(MealPlansSheet, { initialPlan: plan });
  await dom.click('Made-up bowl');
  names.clear();
  await change('Made-up sauce (g)', 'onValue', 100);
  assert.equal(names.get('Made-up sauce'), true);
  names.clear();
  await change('Made-up sauce (g)', 'onValue', 80);
  assert.equal(steppers.get('Made-up sauce (g)')!.value, 80);
  assert.equal(names.has('Made-up sauce'), false, 'no estimate line any more');
});

test('the plan card hands the mark to its ingredient lines', async () => {
  world.plans = { plans: [plan], activePlanId: 'p1' };
  await draw(ActiveMealPlan, { date: '2026-10-11', onManage: () => {}, onSetup: () => {} });
  await dom.click('Show planned meals');
  assert.equal(names.get('Made-up sauce · 100 g'), true);
});
