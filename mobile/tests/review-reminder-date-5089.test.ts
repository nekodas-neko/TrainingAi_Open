import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { alertSignature, type Alert } from '../src/features/platform/data/models.ts';
import { planDailyReminders, reviewDateOf } from '../src/features/platform/data/daily-reminders.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, setup } from './nutrition-fixture-4427.ts';

// #5089: an evening review reminder tapped after midnight opened the new day, so a check-in saved
// there landed on the wrong date. It now carries its day, and the review opens on it.
const base = '../../src/features/nutrition/';
const stubs = here('./nutrition-screen-stubs-4791.ts');
const file = (path: string) => here(base + path);
const dom = await loadDom([
  { from: file('screens/NutritionScreen.tsx'), to: here('./review-sheet-probe-5089.ts'), specifiers: ['../components/EndOfDaySheet'] },
  {
    from: file('screens/NutritionScreen.tsx'), to: stubs,
    specifiers: [
      '../../../integrations/feedback/haptics', '../../../shared/theme/ThemeProvider', '../../../shared/ui',
      '../../../shared/ui/layoutMotion', '../../../shared/ui/undo/UndoProvider',
      '../../../shared/ui/useReducedMotion', '../../health/components/MetricLogSheet',
      '../../health/data/HealthDataProvider', '../../meal-plans/components/MealPlansSheet',
      '../../meal-plans/data/estimated-meals', '../../workouts/data/WorkoutDataProvider',
      '../components/FoodLogger', '../components/MealSectionHeader', '../components/NutritionElements',
      '../components/NutritionRecordsCard', '../components/NutritionSettings', '../components/RecipesSheet', '../components/WaterButton',
      'expo-crypto',
    ],
  },
  ...['NutritionEnergyCard', 'FoodLoggingComplete', 'WeeklyNutrition', 'SupplementsSection'].map((c) => ({
    from: file(`components/${c}.tsx`), to: stubs,
    specifiers: [
      '../../../core/reporting/index.ts', '../../../integrations/feedback/haptics',
      '../../../shared/theme/ThemeProvider', '../../../shared/theme/tokens', '../../../shared/theme/alpha',
      '../../../shared/ui', '../../../shared/ui/Pressable', '../../platform/components/NutritionReminders',
      '../../workouts/data/WorkoutDataProvider', '../../workouts/data/useWorkoutDraft', './VialSheet',
      'expo-crypto',
    ],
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
const { opened } = await import('./fixtures/review-sheet-probe-5089.ts');

const t = setup();
after(async () => {
  await dom.act(async () => dom.root.render(null));
  t.store.cancel();
});
const dayBefore = '2026-09-18';

test('both review reminders carry their own day, without rewriting one already scheduled', () => {
  const alerts = planDailyReminders('u1', {
    today: date, tz: 'Australia/Brisbane', supplements: [], estimateMealTypeIds: [], loggedMealTypeIds: [],
    mealTypes: [{ id: 'm', name: 'Lunch', emoji: '', timeEndHour: 14, required: true, remindersEnabled: false }],
    bedtime: null, mealReminders: true, dayReviewReminders: true,
  }).filter((alert: Alert) => alert.target === 'review');
  assert.equal(alerts.length, 4);
  for (const alert of alerts) {
    assert.ok(alert.id.endsWith(`:${alert.date}`));
    const { date: _, ...before } = alert;
    assert.equal(alertSignature(alert), alertSignature(before));
  }
});

test('a reminder from the build before takes its day from its id', () => {
  assert.equal(reviewDateOf({ date: dayBefore }), dayBefore);
  assert.equal(reviewDateOf({ date: null, responseId: `u1:day-review:${dayBefore}:1790000000` }), dayBefore);
  assert.equal(reviewDateOf({ responseId: `u1:meals-before-bed:${dayBefore}:1790000000` }), dayBefore);
  assert.equal(reviewDateOf({ responseId: 'something-else:1' }), undefined);
});

test('the review opens on the reminder’s day from a cold start, and stays there', async () => {
  await t.open();
  const show = (today: string, reviewRequest: object) =>
    dom.act(async () => {
      dom.root.render(
        dom.h(NutritionStoreProvider, { store: t.store, today, timezone: 'Australia/Brisbane' },
          dom.h(NutritionScreen, { openAccount: () => {}, reviewRequest })),
      );
      await dom.wait(30);
    });
  await show(date, { count: 1, date: dayBefore });
  assert.equal(opened.date, dayBefore);
  // Asked for today, and open over midnight: the day it was opened on is the one it saves.
  await show(date, { count: 2 });
  assert.equal(opened.date, date);
  await show('2026-09-20', { count: 2 });
  assert.equal(opened.date, date);
});
