// #4791 item 1.3: a logged food renders each Nutrition day card for the food, not for every status
// publish. The real screen, the real cards, the real provider and store run; only the leaf UI and
// the other providers are stand-ins. A card's renders are counted by its own useTheme call.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const base = '../../src/features/nutrition/';
const stubs = here('./nutrition-screen-stubs-4791.ts');
const screenSpecifiers = [
  '../../../integrations/feedback/haptics', '../../../shared/theme/ThemeProvider', '../../../shared/ui',
  '../../../shared/ui/layoutMotion', '../../../shared/ui/undo/UndoProvider',
  '../../../shared/ui/useReducedMotion', '../../health/components/MetricLogSheet',
  '../../health/data/HealthDataProvider', '../../meal-plans/components/MealPlansSheet',
  '../../meal-plans/data/estimated-meals', '../../workouts/data/WorkoutDataProvider',
  '../components/EndOfDaySheet', '../components/FoodLogger', '../components/MealSectionHeader',
  '../components/NutritionElements', '../components/NutritionRecordsCard',
  '../components/NutritionSettings', '../components/RecipesSheet', 'expo-crypto',
];
const cardSpecifiers = [
  '../../../core/reporting/index.ts', '../../../integrations/feedback/haptics',
  '../../../shared/theme/ThemeProvider', '../../../shared/theme/tokens', '../../../shared/theme/alpha',
  '../../../shared/ui', '../../../shared/ui/Pressable', '../../platform/components/NutritionReminders',
  '../../workouts/data/WorkoutDataProvider', '../../workouts/data/useWorkoutDraft', './VialSheet',
  'expo-crypto',
];
const file = (path: string) => here(base + path);
const dom = await loadDom([
  { from: file('screens/NutritionScreen.tsx'), to: stubs, specifiers: screenSpecifiers },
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
]);
const { NutritionStoreProvider } = await import(file('data/NutritionProvider.tsx'));
const { NutritionScreen } = await import(file('screens/NutritionScreen.tsx'));
const { renders } = await import('./fixtures/nutrition-screen-stubs-4791.ts');

const t = setup();
test('one logged food: no day card renders for the status publishes around it', async () => {
  await t.open();
  await dom.act(async () =>
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(NutritionScreen, { openAccount: () => {} })),
    ),
  );
  await dom.act(async () => dom.wait(50));
  const before = { ...renders };
  let publishes = 0;
  t.store.subscribe(() => publishes++);
  await dom.act(async () => {
    await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
    await t.store.sync();
    await t.settle();
    await dom.wait(50);
  });
  const delta: Record<string, number> = {};
  for (const k of Object.keys(renders)) delta[k] = renders[k] - (before[k] ?? 0);
  console.log(`one logged food: ${publishes} publishes; card renders ${JSON.stringify(delta)}`);
  // On main every publish renders the screen and each card: 9 renders for these 9 publishes. Now only
  // a publish that rebuilds the day's view (or the card's own pending flag) renders them. Pinned
  // exactly so a regression shows.
  assert.equal(publishes, 9);
  assert.deepEqual(delta, {
    NutritionScreen: 5,
    NutritionEnergyCard: 5,
    FoodLoggingComplete: 5,
    WeeklyNutrition: 5,
    SupplementsSection: 7,
  });
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
