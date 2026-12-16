// #4791: the ingredient picker reads the food list and the retired list, not the whole nutrition
// state, so a logged food that changes neither does not render it. The real picker, provider and store.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const base = '../../src/features/nutrition/';
const stubs = here('./ingredient-picker-stubs-4791.ts');
const providerStubs = here('./nutrition-screen-stubs-4791.ts');
const file = (path: string) => here(base + path);
const dom = await loadDom([
  {
    from: file('components/IngredientPicker.tsx'), to: stubs,
    specifiers: ['expo-crypto', '../../../shared/ui', './NutritionElements', '../data/useFoodSearch'],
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
const { IngredientPicker } = await import(file('components/IngredientPicker.tsx'));
const { counts } = await import('./fixtures/ingredient-picker-stubs-4791.ts');

// Window 0: readers are woken at every publish, so the count is per publish, not per wake-up.
const t = setup(undefined, 0);
test('one logged food renders the ingredient picker for none of its publishes', async () => {
  await t.open();
  await dom.act(async () =>
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(IngredientPicker, { onClose: () => {}, onChoose: () => {} })),
    ),
  );
  await dom.act(async () => dom.wait(50));
  const before = counts.renders;
  let publishes = 0;
  t.store.subscribe(() => publishes++);
  await dom.act(async () => {
    await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
    await t.store.sync();
    await t.settle();
    await dom.wait(50);
  });
  const rendered = counts.renders - before;
  console.log(`ingredient picker: ${publishes} publishes, ${rendered} renders`);
  assert.equal(publishes, 13);
  // On main the picker read the whole state and rendered for each data publish (7 of the 13).
  assert.equal(rendered, 0);
});

test('a food new to the library still reaches the picker', async () => {
  const before = counts.renders;
  await dom.act(async () => {
    await t.store.logFoods([{ ...rice, id: '10000000-0000-4000-8000-000000000999', name: 'Lentils', quantityMultiplier: 1 }], date, mealType.id);
    await dom.wait(50);
  });
  assert.ok(counts.renders > before, 'the new food rendered the picker');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
