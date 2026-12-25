import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, setup } from './nutrition-fixture-4427.ts';

// #4146: the energy card, then "Log food" with water beside it, the meals, then My foods and the meal plan.
const base = '../../src/features/nutrition/';
const file = (path: string) => here(base + path);
const stubs = here('./nutrition-order-stubs-4146.ts');
const providerStubs = here('./nutrition-screen-stubs-4791.ts');
const dom = await loadDom([
  {
    from: file('screens/NutritionScreen.tsx'), to: stubs,
    specifiers: [
      '../../../integrations/feedback/haptics', '../../../shared/theme/ThemeProvider', '../../../shared/ui',
      '../../../shared/ui/layoutMotion', '../../../shared/ui/undo/UndoProvider',
      '../../../shared/ui/useReducedMotion', '../../health/components/MetricLogSheet',
      '../../health/data/HealthDataProvider', '../../meal-plans/components/MealPlansSheet',
      '../../workouts/data/WorkoutDataProvider', '../components/EndOfDaySheet', '../components/FoodLogger',
      '../components/MealSectionHeader', '../components/NutritionElements', '../components/NutritionRecordsCard',
      '../components/NutritionSettings', '../components/RecipesSheet', '../components/NutritionEnergyCard',
      '../components/FoodLoggingComplete', '../components/WeeklyNutrition', '../components/SupplementsSection',
      'expo-crypto',
    ],
  },
  {
    from: file('components/WaterButton.tsx'), to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/ui/TouchSurface', '../../../shared/theme/ThemeProvider'],
  },
  {
    from: file('data/NutritionProvider.tsx'), to: providerStubs,
    specifiers: [
      'expo-crypto', '../../../core/storage/StorageProvider', '../../account/AccountProvider',
      '../../workouts/data/useWorkoutDraft', '../../home/data/HomeProvider',
      '../../workouts/data/WorkoutDataProvider', '../../../core/sync/resume',
    ],
  },
  { from: file('data/reconnect.ts'), to: providerStubs, specifiers: ['../../../core/sync/resume'] },
]);
const { NutritionStoreProvider } = await import(file('data/NutritionProvider.tsx'));
const { NutritionScreen } = await import(file('screens/NutritionScreen.tsx'));
const { state } = await import('./fixtures/nutrition-order-stubs-4146.ts');

const t = setup();
after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
const marks = () => [...document.querySelectorAll('[data-mark]')].map((e) => e.getAttribute('data-mark'));
const tap = async (mark: string) =>
  dom.act(async () => document.querySelector<HTMLElement>(`[data-mark="${mark}"]`)!.click());
async function show(day?: string) {
  await t.open();
  if (day) await t.store.refresh('logs', day, true);
  await dom.act(async () => {
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(NutritionScreen, { key: Math.random(), openAccount: () => {}, dateRequest: day ? { date: day, count: 1 } : undefined })),
    );
    await dom.wait(50);
  });
  // The first read of a day lands after the first paint; wait for the day's cards.
  for (let i = 0; i < 100 && !marks().includes('energy'); i++) await dom.act(async () => dom.wait(20));
}
const review = 'Review today';

test('today: energy, log food and water, meals, My foods and the plan, then the rest as before', async () => {
  await show();
  const meals = marks().filter((mark) => mark!.startsWith('meal '));
  assert.ok(meals.length > 0);
  assert.deepEqual(marks(), [
    'energy', 'Log food', 'water', ...meals, 'plan', 'My foods',
    'logging complete', 'week', 'supplements', review,
  ]);
});

test('the water button says Water with no known total, 0 ml with nothing logged, then the amount, and opens the water sheet', async () => {
  for (const [ml, amount] of [[null, 'Water'], [0, '0 ml'], [750, '750 ml'], [1250, '1.3 L']] as const) {
    state.waterMl = ml;
    await show();
    const water = document.querySelector('[data-mark="water"]')!;
    assert.equal(water.textContent, amount);
    assert.equal(water.getAttribute('aria-label'), ml === null ? 'Water' : `Water, ${amount}`);
  }
  await tap('water');
  assert.match(document.body.textContent!, /water sheet/);
});

test('Log food and My foods open what they opened', async () => {
  await show();
  await tap('Log food');
  assert.match(document.body.textContent!, /food logger/);
  await show();
  await tap('My foods');
  assert.match(document.body.textContent!, /my foods sheet/);
});

test('a past day keeps the order without the parts that are only for today', async () => {
  await show('2026-10-09');
  const meals = marks().filter((mark) => mark!.startsWith('meal '));
  assert.deepEqual(marks().slice(0, -1), ['energy', ...meals, 'logging complete', 'week']);
});
