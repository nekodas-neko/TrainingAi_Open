// #5343, #5344 on the saved-meal editor and both plan-meal editors, with their real amount boxes.
// Made-up foods.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { amountRedirects, button, errorUnder, input, leave, typeInto } from './fixtures/amount-box-5343.ts';

const stubs = here('./amount-sheet-stubs-5343.ts');
// Read before the redirects are in place, so from the stand-ins that import nothing native.
const provided = new Set([
  ...Object.keys(await import('./fixtures/ingredient-sheets-stubs-3999.ts')), 'NumericStepper', 'DecimalStepper', 'AmountDisclosure',
]);
function redirect(path: string) {
  const from = here(`../../src/features/${path}`);
  const specifiers = [...readFileSync(new URL(from), 'utf8').matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)'/gm)]
    .filter(([, list]) => {
      const wanted = list.split(',').map((n) => n.trim().split(' as ')[0]).filter((n) => n && n !== 'type');
      return wanted.every((n) => provided.has(n));
    })
    .map((m) => m[2])
    // The amount box itself runs for real.
    .filter((s) => s !== './QuantityStepper');
  return { from, to: stubs, specifiers };
}
const recipes = 'nutrition/components/RecipesSheet.tsx';
const plans = 'meal-plans/components/MealPlansSheet.tsx';
const dom = await loadDom([
  redirect(recipes),
  redirect(plans),
  {
    from: here('../../src/features/nutrition/components/QuantityStepper.tsx'),
    to: stubs,
    specifiers: [],
  },
  ...amountRedirects,
]);
const { world } = await import('./fixtures/ingredient-sheets-stubs-3999.ts');
const { RecipesSheet } = await import(here(`../../src/features/${recipes}`));
const { MealPlansSheet } = await import(here(`../../src/features/${plans}`));
after(async () => dom.act(async () => dom.root.render(null)));

const act = (fn: () => Promise<unknown>) => dom.act(fn);
const type = (label: string, text: string) => typeInto(act, label, text);
let drawn = 0;
const draw = (component: unknown, props: object) =>
  dom.act(async () =>
    dom.root.render(dom.h('div', { key: drawn++ }, dom.h(component, { onClose: () => {}, ...props }))),
  );

const sauce = {
  name: 'Made-up sauce', weightG: 100, caloriesPer100g: 120, proteinPer100g: 3, carbsPer100g: 20, fatPer100g: 2,
};
const meal = {
  id: 'm1', position: 0, name: 'Made-up bowl', targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1,
  ingredients: [sauce],
};
const variant = { dayType: 'all', targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1, meals: [meal] };
const plan = {
  id: 'p1', name: 'Made-up plan', mealsPerDay: 1, targetCalories: 1, stores: [], excludedFoods: [], trainingTime: null,
  variants: [variant], lastReviewedAt: new Date().toISOString(),
};
const food = { id: 'f1', name: 'Made-up sauce', servingSizeG: 50, calories: 120, proteinG: 3, carbsG: 20, fatG: 2 };

async function refused(label: string, typed: string, answer: string, title: string) {
  await type(label, typed);
  await leave(act, label);
  assert.equal(input(label).value, typed, 'what was typed is kept');
  assert.equal(errorUnder(label), answer);
  assert.equal(button(title).disabled, true, `${title} waits`);
}

const toggle = (title: string) =>
  [...(globalThis as any).document.querySelectorAll('button[aria-expanded]')].find(
    (b: any) => b.textContent === title,
  ) as any;

test('a saved meal’s ingredient box: refused amounts hold Save meal; 14 g of 50 g reads 14', async () => {
  world.preset = { name: 'Made-up bowl', items: [{ foodItemId: 'f1', food, quantityMultiplier: 1 }] };
  world.plans = { id: 's1', name: 'Made-up bowl', servings: 1, mealTypeIds: [], items: [] };
  await draw(RecipesSheet, { date: '2026-10-11', onLog: async () => {} });
  await dom.click('open saved meal');
  await dom.click('Edit meal');
  const box = 'Made-up sauce grams';
  await refused(box, '0.4', 'The smallest amount is 0.5 g.', 'Save meal');
  await refused(box, '', 'Enter an amount in grams.', 'Save meal');
  await refused(box, '90000', 'The largest amount is 5,000 g.', 'Save meal');
  await type(box, '14');
  await leave(act, box);
  assert.equal(input(box).value, '14');
  assert.equal(world.draft.items[0].quantityMultiplier, 0.28);
  assert.equal(button('Save meal').disabled, false);
});

test('“Save a copy” waits for a refused amount too', async () => {
  world.preset = { name: 'Made-up bowl', items: [{ foodItemId: 'f1', food, quantityMultiplier: 1 }] };
  world.plans = null;
  (world as any).meals = [
    { id: 's1', name: 'Made-up bowl', servings: 1, mealTypeIds: [], items: [],
      totals: { calories: 120, proteinG: 3, carbsG: 20, fatG: 2 } },
  ];
  await draw(RecipesSheet, { date: '2026-10-11', onLog: async () => {} });
  await dom.click('Build a meal');
  await dom.click('Save meal');
  assert.equal(button('Save a copy').disabled, false);
  await refused('Made-up sauce grams', '0.4', 'The smallest amount is 0.5 g.', 'Save a copy');
  delete (world as any).meals;
});

test('logging a saved meal: the portions box says its limit, and takes a comma', async () => {
  const logged: number[] = [];
  world.preset = {};
  world.plans = {
    id: 's1', name: 'Made-up bowl', servings: 2, totals: { calories: 100, proteinG: 1, carbsG: 1, fatG: 1 },
    mealTypeIds: [], items: [{ foodItemId: 'f1', quantityMultiplier: 1, foodItem: food }],
  };
  await draw(RecipesSheet, {
    date: '2026-10-11', initialSelected: world.plans,
    onLog: async (_meal: unknown, _bucket: string, portions: number) => void logged.push(portions),
  });
  await type('Portions', '0');
  assert.equal(errorUnder('Portions'), 'The smallest amount is 0.02 portions.');
  assert.equal(button('Log meal').disabled, true);
  await type('Portions', '1,5');
  assert.equal(errorUnder('Portions'), null);
});

test('a plan being built: its grams box holds Save plan', async () => {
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
  await act(async () => void toggle('Edit ingredients').click());
  await refused('Made-up sauce (g)', '0', 'The smallest amount is 0.1 g.', 'Save plan');
  await type('Made-up sauce (g)', '80');
  assert.equal(button('Save plan').disabled, false);
});

test('a saved plan meal: its grams box holds Save changes', async () => {
  world.preset = {};
  world.plans = { plans: [plan], activePlanId: 'p1' };
  await draw(MealPlansSheet, { initialPlan: plan });
  await dom.click('Made-up bowl');
  await refused('Made-up sauce (g)', '', 'Enter an amount in grams.', 'Save changes');
  await refused('Made-up sauce (g)', '7000', 'The largest amount is 5,000 g.', 'Save changes');
  await type('Made-up sauce (g)', '80,5');
  assert.equal(input('Made-up sauce (g)').value, '80,5');
  assert.equal(button('Save changes').disabled, false);
});

test('a plan’s ingredient list, and the day around it, cannot be closed over a refused amount', async () => {
  world.preset = {};
  world.plans = { plans: [plan], activePlanId: 'p1' };
  await draw(MealPlansSheet, { initialPlan: plan });
  await dom.click('Made-up bowl');
  world.preset = {
    step: 6,
    restrictionsLoaded: true,
    draft: {
      planName: 'Made-up plan', allergies: [], droppedPins: [], macrosAdjusted: false,
      targetCalories: 1, targetCarbsG: 1,
      variants: [{ ...variant, dayType: 'training' }, { ...variant, dayType: 'rest' }],
    },
  };
  world.plans = { plans: [], activePlanId: null };
  await draw(MealPlansSheet, { startSetup: true });
  await act(async () => void toggle('Edit ingredients').click());
  await type('Made-up sauce (g)', '0');
  for (const title of ['Edit ingredients', 'training days']) {
    await act(async () => void toggle(title).click());
    assert.equal(!!input('Made-up sauce (g)'), true, `${title} stays open`);
  }
  assert.equal(button('Save plan').disabled, true);
  await type('Made-up sauce (g)', '80');
  await act(async () => void toggle('Edit ingredients').click());
  assert.equal(!!input('Made-up sauce (g)'), false);
});
