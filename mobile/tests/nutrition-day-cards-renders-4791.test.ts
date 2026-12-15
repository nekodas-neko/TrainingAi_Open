// #4791 item 1.3: the day cards of the Nutrition screen read narrow slices, so the publishes that
// carry no figure they draw (syncing, loading, a read-back of a food that did not change them)
// no longer render them. The real provider and store run; the readers are the hook sets the cards
// call now and the whole-store reader they called before.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const read = (path: string) =>
  readFileSync(new URL(`../src/features/nutrition/components/${path}.tsx`, import.meta.url), 'utf8');

test('the five day cards no longer take the whole store', () => {
  for (const name of [
    'DayTotals',
    'NutritionEnergyCard',
    'WeeklyNutrition',
    'SupplementsSection',
    'FoodLoggingComplete',
  ]) {
    assert.doesNotMatch(read(name), /useNutrition\(/, `${name} reads slices`);
  }
});

const providerFile = here('../../src/features/nutrition/data/NutritionProvider.tsx');
const stubs = here('./nutrition-provider-stubs-4791.ts');
const dom = await loadDom([
  {
    from: providerFile,
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../../core/storage/StorageProvider',
      '../../account/AccountProvider',
      '../../workouts/data/useWorkoutDraft',
      '../../home/data/HomeProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../../core/sync/resume',
    ],
  },
  {
    from: here('../../src/features/nutrition/data/reconnect.ts'),
    to: stubs,
    specifiers: ['../../../core/sync/resume'],
  },
]);
const { NutritionStoreProvider, useNutrition, useNutritionView, useNutritionBase, useNutritionSelector, useFoodLogPending } =
  await import(providerFile);

const renders = { whole: 0, cards: 0 };
function Whole() {
  const n = useNutrition(date);
  void n.view.totals;
  renders.whole++;
  return null;
}
// What DayTotals, the energy card, the weekly card, supplements and the complete bar read.
function Cards() {
  useNutritionView(date);
  useNutritionBase();
  useFoodLogPending(date);
  useNutritionSelector((s: { loaded: string[] }) => s.loaded.includes('checkin:' + date));
  renders.cards++;
  return null;
}

const t = setup();
test('one logged food: the cards render for the food and not for each status publish', async () => {
  await t.open();
  await dom.act(async () =>
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(Whole), dom.h(Cards)),
    ),
  );
  await dom.act(async () => dom.wait(30));
  const before = { ...renders };
  let publishes = 0;
  t.store.subscribe(() => publishes++);
  await dom.act(async () => {
    await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
    await t.store.sync();
    await t.settle();
    await dom.wait(30);
  });
  const whole = renders.whole - before.whole;
  const cards = renders.cards - before.cards;
  console.log(`one logged food: ${publishes} publishes, whole-store reader ${whole} renders, day cards ${cards}`);
  assert.ok(cards < whole, `cards ${cards} < whole-store reader ${whole}`);
  assert.ok(cards <= 7, `the day cards render ${cards} times`);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
