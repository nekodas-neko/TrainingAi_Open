import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4146: the meal plan shares a card with "My foods"; with an active plan the whole plan card stands there.
const planFile = here('../../src/features/meal-plans/components/PlanMeals.tsx');
const dom = await loadDom([
  {
    from: planFile, to: here('./meal-plan-card-stubs-4146.ts'),
    specifiers: [
      '../data/log-plan-meal', './EstimatedMeals', '../data/next-session', '../usePlanEstimates', 'expo-crypto',
      '../../../shared/ui/Pressable', '../../../shared/ui', '../../workouts/data/resource-wait',
      '../../../shared/theme/ThemeProvider', '../../health/data/models', '../../nutrition/components/NutritionElements',
      '../../nutrition/data/models', '../../nutrition/data/NutritionProvider', '../../nutrition/data/recipes',
      '../../nutrition/components/IngredientName',
      '../../workouts/data/WorkoutDataProvider', '../../nutrition/data/food-values',
    ],
  },
]);
const { ActiveMealPlan } = await import(planFile);
const { state, ListRow } = await import('./fixtures/meal-plan-card-stubs-4146.ts');
after(async () => dom.act(async () => dom.root.render(null)));

const calls: string[] = [];
const show = async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(ActiveMealPlan, {
        key: Math.random(), date: '2026-10-11', onLogFood: () => {},
        foodsRow: dom.h(ListRow as never, { title: 'My foods', onPress: () => calls.push('foods') }),
        onManage: () => calls.push('manage'), onSetup: () => calls.push('setup'),
        onStepByStep: () => calls.push('steps'),
      }),
    ),
  );
};
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent);
const cards = () => [...document.querySelectorAll('section')];

test('with no plan one card holds My foods and Meal plan, and does what it did', async () => {
  state.plans = { plans: [], activePlanId: null };
  await show();
  assert.equal(cards().length, 1);
  assert.deepEqual(buttons(), ['My foods', 'Meal plan · Build one with your coach', 'Prefer the step-by-step setup?']);
  calls.length = 0;
  for (const label of buttons()) await dom.click(label!);
  assert.deepEqual(calls, ['foods', 'setup', 'steps']);
});

test('with an active plan the whole plan card stands under My foods', async () => {
  const variant = { dayType: 'all', meals: [], targetCalories: 2000, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1 };
  state.plans = {
    activePlanId: 'p1',
    plans: [{ id: 'p1', name: 'Made-up plan', variants: [variant], lastReviewedAt: new Date().toISOString() }],
  };
  await show();
  assert.equal(cards().length, 2);
  assert.match(cards()[1].textContent!, /Made-up plan/);
  assert.deepEqual(buttons(), ['My foods', 'Show planned meals', 'Manage plan']);
  calls.length = 0;
  await dom.click('Manage plan');
  await dom.click('My foods');
  assert.deepEqual(calls, ['manage', 'foods']);
});

test('while the plan is being read My foods is already there', async () => {
  state.plans = null;
  state.loading = true;
  await show();
  assert.deepEqual(buttons(), ['My foods']);
  assert.ok(document.querySelector('progress'));
  state.loading = false;
});

test('the estimated meals stand above the day’s meals, the review card below with the plan', async () => {
  const variant = { dayType: 'all', meals: [], targetCalories: 2000, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1 };
  state.loading = false;
  state.plans = {
    activePlanId: 'p1',
    plans: [{ id: 'p1', name: 'Made-up plan', variants: [variant], lastReviewedAt: '2020-01-01T00:00:00Z' }],
  };
  await dom.act(async () =>
    dom.root.render(
      dom.h(ActiveMealPlan, {
        key: Math.random(), date: '2026-10-11', onLogFood: () => {}, onManage: () => {}, onSetup: () => {},
        foodsRow: dom.h(ListRow as never, { title: 'My foods', onPress: () => {} }),
      }, dom.h('p', null, 'the meals')),
    ),
  );
  const text = document.getElementById('root')!.textContent!;
  const at = ['estimated meals', 'the meals', 'My foods', 'Time to review your meal plan', 'Made-up plan'].map((part) =>
    text.indexOf(part),
  );
  assert.ok(at.every((position, i) => position >= 0 && (i === 0 || position > at[i - 1])), `${at}`);
});
