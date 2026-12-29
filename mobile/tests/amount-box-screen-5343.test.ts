// #5343, #5344 on the real Nutrition screen: editing a logged row and scaling a logged meal.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';
import { amountRedirects, button, errorUnder, input, typeInto } from './fixtures/amount-box-5343.ts';

const base = '../../src/features/nutrition/';
const stubs = here('./amount-screen-stubs-5343.ts');
const file = (path: string) => here(base + path);
const cardSpecifiers = [
  '../../../core/reporting/index.ts', '../../../integrations/feedback/haptics',
  '../../../shared/theme/ThemeProvider', '../../../shared/theme/tokens', '../../../shared/theme/alpha',
  '../../../shared/ui', '../../../shared/ui/Pressable', '../../platform/components/NutritionReminders',
  '../../workouts/data/WorkoutDataProvider', '../../workouts/data/useWorkoutDraft', './VialSheet',
  'expo-crypto',
];
const dom = await loadDom([
  {
    from: file('screens/NutritionScreen.tsx'), to: stubs,
    specifiers: [
      '../../../integrations/feedback/haptics', '../../../shared/theme/ThemeProvider', '../../../shared/ui',
      '../../../shared/ui/layoutMotion', '../../../shared/ui/undo/UndoProvider',
      '../../../shared/ui/useReducedMotion', '../../health/components/MetricLogSheet',
      '../../health/data/HealthDataProvider', '../../meal-plans/components/MealPlansSheet',
      '../../meal-plans/data/estimated-meals', '../../workouts/data/WorkoutDataProvider',
      '../components/EndOfDaySheet', '../components/FoodLogger', '../components/MealSectionHeader',
      '../components/NutritionElements', '../components/NutritionRecordsCard',
      '../components/NutritionSettings', '../components/RecipesSheet', '../components/WaterButton', 'expo-crypto',
    ],
  },
  ...['NutritionEnergyCard', 'FoodLoggingComplete', 'WeeklyNutrition', 'SupplementsSection'].map((c) => ({
    from: file(`components/${c}.tsx`), to: stubs, specifiers: cardSpecifiers,
  })),
  {
    from: file('data/NutritionProvider.tsx'), to: stubs,
    specifiers: [
      'expo-crypto', '../../../core/storage/StorageProvider', '../../account/AccountProvider',
      '../../workouts/data/useWorkoutDraft', '../../home/data/HomeProvider',
      '../../workouts/data/WorkoutDataProvider', '../../../core/sync/resume',
    ],
  },
  { from: file('data/reconnect.ts'), to: stubs, specifiers: ['../../../core/sync/resume'] },
  { from: file('data/useRecordedIntake.ts'), to: stubs, specifiers: ['../../workouts/data/WorkoutDataProvider'] },
  ...amountRedirects,
]);
const { NutritionStoreProvider } = await import(file('data/NutritionProvider.tsx'));
const { NutritionScreen } = await import(file('screens/NutritionScreen.tsx'));
const act = (fn: () => Promise<unknown>) => dom.act(fn);

let t: ReturnType<typeof setup>;
let drawn = 0;
async function screen(quantities: number[]) {
  t?.store.cancel();
  t = setup();
  await t.open();
  await dom.act(async () => {
    await t.store.logFoods(quantities.map((quantityMultiplier) => ({ ...rice, quantityMultiplier })), date, mealType.id);
  });
  await dom.act(async () =>
    dom.root.render(
      dom.h(NutritionStoreProvider, { key: ++drawn, store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(NutritionScreen, { openAccount: () => {} })),
    ),
  );
  await dom.act(async () => dom.wait(50));
}
const held = () => t.store.view(date).logs.map((l) => l.quantityMultiplier);
after(async () => {
  await dom.act(async () => dom.root.render(null));
  t?.store.cancel();
});

test('editing a logged row: an unusable amount holds Save and Duplicate and says why', async () => {
  await screen([1]);
  await dom.click('Rice');
  for (const [typed, answer] of [
    ['', 'Enter an amount of servings.'],
    ['0', 'The smallest amount is 0.01 servings.'],
    ['101', 'The largest amount is 100 servings.'],
  ]) {
    await typeInto(act, 'Servings', typed);
    assert.equal(input('Servings').value, typed);
    assert.equal(errorUnder('Servings'), answer);
    assert.equal(button('Save').disabled, true);
    assert.equal(button('Duplicate').disabled, true);
  }
  await typeInto(act, 'Servings', '1,5');
  assert.equal(errorUnder('Servings'), null);
  await dom.click('Save');
  assert.deepEqual(held(), [1.5]);
});

test('a row holding a float tail opens rounded, and saving it untouched keeps the stored quantity', async () => {
  const stored = 0.1 + 0.2;
  await screen([stored]);
  await dom.click('Rice');
  assert.equal(input('Servings').value, '0.3');
  await dom.click('Save');
  assert.deepEqual(held(), [stored]);
});

test('scaling a logged meal: the box says its limit and takes a comma', async () => {
  await screen([1, 2]);
  await dom.click('Edit meal portion');
  await typeInto(act, 'Scale this meal', '0');
  assert.equal(errorUnder('Scale this meal'), 'The smallest amount is 0.01 times.');
  assert.equal(button('Save meal portion').disabled, true);
  assert.equal(button('Duplicate meal').disabled, true);
  await typeInto(act, 'Scale this meal', '1,5');
  await dom.click('Save meal portion');
  assert.deepEqual([...held()].sort(), [1.5, 3]);
});
