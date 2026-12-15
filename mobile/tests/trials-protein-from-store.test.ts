import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NutritionStore, emptyNutrition, type NutritionState } from '../src/features/nutrition/data/NutritionStore.ts';
import { proteinView, weekDates, type DayLogs } from '../src/features/trials/data/protein-meals.ts';
import { askForDays, proteinReadsFrom } from '../src/features/trials/data/protein-store-reads.ts';

const TODAY = '2026-12-12';
const dates = weekDates(TODAY);
const type = (id: string, name: string, sortOrder: number) => ({ id, name, emoji: '', sortOrder, timeStartHour: 0, timeEndHour: 24, remindersEnabled: false, required: false });
const log = (date: string, mealTypeId: string, proteinG: number) => ({
  id: `${date}-${mealTypeId}-${proteinG}`,
  date,
  mealTypeId,
  proteinG,
  foodItem: { id: `food-${proteinG}` },
});

/** What the phone holds: no connection is involved anywhere in this file. */
function held(days: Record<string, ReturnType<typeof log>[]>, loadedDays: string[]): NutritionState {
  return {
    ...emptyNutrition,
    data: { ...emptyNutrition.data, mealTypes: [type('lunch', 'Lunch', 2), type('breakfast', 'Breakfast', 1)], days: days as never },
    loaded: ['mealTypes', ...loadedDays.map((d) => 'logs:' + d)],
  };
}

test('Protein by meal reads the meal types and seven days the phone holds, and shows the figures the network read did', () => {
  const state = held(
    { [dates[6]]: [log(dates[6], 'breakfast', 20), log(dates[6], 'breakfast', 12), log(dates[6], 'lunch', 40)], [dates[5]]: [log(dates[5], 'breakfast', 28)] },
    dates,
  );
  const reads = proteinReadsFrom(state, dates);
  assert.deepEqual(reads.mealTypes, [{ id: 'lunch', name: 'Lunch', sortOrder: 2 }, { id: 'breakfast', name: 'Breakfast', sortOrder: 1 }]);
  const expected: DayLogs[] = dates.map((date) => ({ date, logs: [] }));
  expected[6].logs = [{ mealTypeId: 'breakfast', proteinG: 20 }, { mealTypeId: 'breakfast', proteinG: 12 }, { mealTypeId: 'lunch', proteinG: 40 }];
  expected[5].logs = [{ mealTypeId: 'breakfast', proteinG: 28 }];
  const view = proteinView(reads.mealTypes!, reads.days, TODAY, 30);
  assert.deepEqual(view, proteinView(reads.mealTypes!, expected, TODAY, 30));
  assert.deepEqual(view.today.map((r) => [r.name, r.grams]), [['Breakfast', 32], ['Lunch', 40]]);
  assert.equal(view.missingDays, 0);
});

test('it works offline: a day this phone never downloaded is named missing, a downloaded empty day is not', () => {
  const state = held({}, [dates[3], dates[6]]);
  const reads = proteinReadsFrom(state, dates);
  assert.equal(reads.days[3].logs?.length, 0, 'downloaded and empty is a day with nothing logged');
  assert.equal(reads.days[0].logs, null, 'never downloaded is not read');
  assert.equal(proteinView(reads.mealTypes!, reads.days, TODAY, null).missingDays, 5);
  assert.equal(proteinReadsFrom(emptyNutrition, dates).mealTypes, null, 'no meal list held: nothing to show yet');
});

test('the screen and the hook use no network read of their own: a missing day comes through the nutrition store', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const sources = ['screens/ProteinByMealTrialScreen.tsx', 'data/protein-reads.ts', 'data/protein-store-reads.ts'].map((p) => readFileSync(new URL(p, root), 'utf8'));
  for (const source of sources) assert.doesNotMatch(source, /useTrialResource|useWorkoutResource|foodLogsSpec|fetch\(|\.get\(/);
});

test('while the Trial is on, each of the seven days is asked for, so a day never opened is read; off, nothing is asked (#4800)', async () => {
  const disk = new Map<string, string>();
  const asked: string[] = [];
  const server: Record<string, ReturnType<typeof log>[]> = { [dates[2]]: [log(dates[2], 'breakfast', 25)], [dates[6]]: [log(dates[6], 'lunch', 30)] };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>) => {
      if (path.endsWith('meal-types')) return [type('lunch', 'Lunch', 2), type('breakfast', 'Breakfast', 1)];
      if (path.endsWith('food-logs')) {
        asked.push(query?.date ?? '');
        return (server[query?.date ?? ''] ?? []).map((row) => ({
          id: row.id,
          date: row.date,
          mealTypeId: row.mealTypeId,
          foodItemId: row.foodItem.id,
          quantityMultiplier: 1,
          loggedAt: `${row.date}T02:00:00.000Z`,
          foodItem: { id: row.foodItem.id, name: 'Test food', servingSizeG: 100, calories: 0, proteinG: row.proteinG, carbsG: 0, fatG: 0, source: 'custom' },
          calories: 0,
          proteinG: row.proteinG,
          carbsG: 0,
          fatG: 0,
        }));
      }
      return [];
    },
    post: async () => ({ processed: 0, errors: [] }),
    patch: async () => ({}),
  };
  const store = new NutritionStore(
    { get: async (k: string) => disk.get(k) ?? null, set: async (k: string, v: string) => void disk.set(k, v), remove: async (k: string) => void disk.delete(k) },
    connection as never,
    () => '10000000-0000-4000-8000-000000000001',
  );
  await store.initialize();
  await store.refresh('mealTypes', dates[6]);
  await store.refresh('logs', dates[6]);
  // Only today is held: the other six days have never been opened.
  assert.ok(proteinReadsFrom(store.getSnapshot(), dates).days.slice(0, 6).every((day) => day.logs === null));
  assert.deepEqual(askForDays(store, dates, 'off'), [], 'off asks for nothing');
  assert.deepEqual(askForDays(store, dates, 'loading'), [], 'not yet known to be on asks for nothing');
  asked.length = 0;
  assert.deepEqual(askForDays(store, dates, 'on'), [...dates]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const date of dates.slice(0, 6)) assert.ok(asked.includes(date), `asked for ${date}`);
  const reads = proteinReadsFrom(store.getSnapshot(), dates);
  assert.ok(reads.days.every((day) => day.logs !== null), 'every day is held now');
  assert.deepEqual(reads.days[2].logs, [{ mealTypeId: 'breakfast', proteinG: 25 }]);
});
