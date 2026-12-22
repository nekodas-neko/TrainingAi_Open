// #4430: the Log Food Recent tab is read from this phone: stored days plus logs still queued for
// upload, newest first, no request. A fresh phone with no logs keeps the server read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import * as nutritionStore from '../src/features/nutrition/data/NutritionStore.ts';
import { phoneThenServerRecent } from '../src/features/nutrition/data/food-library.ts';
import { scaledLog } from '../src/features/nutrition/data/models.ts';

const { NutritionStore, emptyNutrition } = nutritionStore;
const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day1 = '2026-03-01';
const day2 = '2026-03-02';
const mealTypeId = id(900);
const mealType = {
  id: mealTypeId, name: 'Lunch', emoji: 'x', sortOrder: 1, timeStartHour: 0, timeEndHour: 24,
  remindersEnabled: false, required: false,
};
const food = (n: number, name: string, extra: Record<string, unknown> = {}) => ({
  id: id(n), name, source: 'manual', servingSizeG: 100, calories: 100 + n,
  proteinG: 1, carbsG: 1, fatG: 1, ...extra,
});
const log = (n: number, foodN: number, name: string, date: string, loggedAt: string) =>
  scaledLog(food(foodN, name) as never, {
    id: id(n), date, mealTypeId, foodItemId: id(foodN), quantityMultiplier: 1, loggedAt,
    savedMealId: null, mealGroupId: null, mealGroupName: null,
  });

function makeStore(days: Record<string, unknown[]>, extra: Record<string, unknown> = {}) {
  const reads: string[] = [];
  const connection = {
    origin: 'https://example.com', userId: 'one', timezone: 'Australia/Brisbane',
    get: async (path: string) => { reads.push(path); throw new TypeError('offline'); },
    post: async (path: string) => { reads.push(path); throw new TypeError('offline'); },
  } as unknown as AccountConnection;
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  let next = 7000;
  const store = new NutritionStore(storage, connection, () => id(next++), () => {}, () => Date.parse(`${day2}T03:00:00Z`));
  (store as unknown as { publish: (p: unknown) => void }).publish({
    ready: true,
    data: { ...emptyNutrition.data, mealTypes: [mealType], days, ...extra },
  });
  return { store, reads };
}
const names = (foods: { name: string }[]) => foods.map((f) => f.name);

test('two days and one queued offline log: the queued food leads, the rest newest first, no request', async () => {
  const { store, reads } = makeStore({
    [day1]: [log(1, 11, 'Oats', day1, `${day1}T00:00:00.000Z`)],
    [day2]: [
      log(2, 12, 'Eggs', day2, `${day2}T00:00:00.000Z`),
      log(3, 11, 'Oats', day2, `${day2}T01:00:00.000Z`),
    ],
  });
  await store.logFoods([{ ...food(13, 'Toast'), quantityMultiplier: 1 } as never], day2, mealTypeId);
  await new Promise((resolve) => setImmediate(resolve));
  const before = reads.length; // the store's own upload attempt for the queued log
  assert.deepEqual(names(store.recentFoods(50)), ['Toast', 'Oats', 'Eggs']);
  assert.equal(reads.length, before, 'reading the list makes no network call');
});

test('a deleted log does not lead the list, unless the food is logged elsewhere', () => {
  const { store } = makeStore({
    [day1]: [log(1, 11, 'Oats', day1, `${day1}T00:00:00.000Z`)],
    [day2]: [log(2, 12, 'Eggs', day2, `${day2}T01:00:00.000Z`)],
  });
  const state = store.getSnapshot();
  const op = (domain: string, payload: Record<string, unknown>) => ({
    id: id(800 + Object.keys(payload).length), domain, date: day2, payload, acknowledged: false,
  });
  const withOps = (ops: unknown[]) =>
    nutritionStore.recentFoodsOf({ ...state, operations: ops } as never, 50);
  assert.deepEqual(names(withOps([op('food_logs', { id: id(2), deleted: true })])), ['Oats']);
  // Eggs also logged on another day: the older log keeps it in the list.
  const both = makeStore({
    [day1]: [log(1, 12, 'Eggs', day1, `${day1}T00:00:00.000Z`), log(4, 11, 'Oats', day1, `${day1}T02:00:00.000Z`)],
    [day2]: [log(2, 12, 'Eggs', day2, `${day2}T01:00:00.000Z`)],
  }).store.getSnapshot();
  assert.deepEqual(
    names(nutritionStore.recentFoodsOf({ ...both, operations: [op('food_logs', { id: id(2), deleted: true })] } as never, 50)),
    ['Oats', 'Eggs'],
  );
});

test('a retired food shows as its keeper', () => {
  const { store } = makeStore(
    { [day2]: [log(1, 21, 'Old Oats', day2, `${day2}T01:00:00.000Z`)] },
    { foods: [food(22, 'Old Oats', { brand: undefined })], retiredFoodIds: [id(21)] },
  );
  const recent = store.recentFoods(50);
  assert.deepEqual(recent.map((f) => f.id), [id(22)]);
});

test('the list is capped at the limit and is the same array while nothing changes', () => {
  const rows = Array.from({ length: 60 }, (_, i) =>
    log(100 + i, 200 + i, `Food ${i}`, day2, new Date(Date.parse(`${day2}T00:00:00Z`) + i * 1000).toISOString()),
  );
  const { store } = makeStore({ [day2]: rows });
  const first = store.recentFoods(50);
  assert.equal(first.length, 50);
  assert.equal(first[0].name, 'Food 59');
  assert.equal(store.recentFoods(50), first);
});

test('a fresh phone, or one holding a single log, keeps the server read on', async () => {
  const { store } = makeStore({});
  assert.equal(store.phoneRecentIsComplete(), false);
  assert.deepEqual(store.recentFoods(50), []);
  await store.logFoods([{ ...food(13, 'Toast'), quantityMultiplier: 1 } as never], day2, mealTypeId);
  assert.equal(store.phoneRecentIsComplete(), false, 'one queued log is not a full list');
  const one = makeStore({ [day2]: [log(1, 11, 'Oats', day2, `${day2}T00:00:00.000Z`)] }).store;
  assert.equal(one.phoneRecentIsComplete(), false);
});

test('one stored day with one log: the phone first, then the server foods, each once', () => {
  const phone = [food(11, 'Oats')] as never[];
  const server = [food(30, 'Rice'), food(11, 'Oats'), food(31, 'Beans')] as never[];
  const merged = phoneThenServerRecent(phone, server, [...phone, ...server] as never[], new Set());
  assert.deepEqual(names(merged), ['Oats', 'Rice', 'Beans']);
});

test('logged then deleted offline: the phone list is empty, so the server read stays on', async () => {
  const { store } = makeStore({});
  await store.logFoods([{ ...food(13, 'Toast'), quantityMultiplier: 1 } as never], day2, mealTypeId);
  const queued = store.getSnapshot().operations.find((op) => op.domain === 'food_logs')!;
  const deleted = {
    ...store.getSnapshot(),
    operations: [...store.getSnapshot().operations, { ...queued, id: id(990), payload: { id: queued.payload.id, deleted: true } }],
  };
  assert.deepEqual(nutritionStore.recentFoodsOf(deleted as never, 50), []);
});

test('12 distinct foods on the phone is complete, 11 is not', () => {
  const days = (count: number) => ({
    [day2]: Array.from({ length: count }, (_, i) =>
      log(100 + i, 200 + i, `Food ${i}`, day2, new Date(Date.parse(`${day2}T00:00:00Z`) + i * 1000).toISOString()),
    ),
  });
  assert.equal(makeStore(days(11)).store.phoneRecentIsComplete(), false);
  assert.equal(makeStore(days(12)).store.phoneRecentIsComplete(), true);
});

test('a tie on loggedAt: the later-listed log leads, and it is stable', () => {
  const at = `${day2}T01:00:00.000Z`;
  const { store } = makeStore({ [day2]: [log(1, 11, 'Oats', day2, at), log(2, 12, 'Eggs', day2, at)] });
  assert.deepEqual(names(store.recentFoods(50)), ['Eggs', 'Oats']);
});

test('a log on a retired food with no keeper on the phone is left out', () => {
  const { store } = makeStore(
    { [day2]: [log(1, 21, 'Old Oats', day2, `${day2}T01:00:00.000Z`)] },
    { retiredFoodIds: [id(21)] },
  );
  assert.deepEqual(store.recentFoods(50), []);
});

test('a denied store returns nothing', () => {
  const { store } = makeStore({ [day2]: [log(1, 11, 'Oats', day2, `${day2}T00:00:00.000Z`)] });
  (store as unknown as { publish: (p: unknown) => void }).publish({ ...store.getSnapshot(), denied: true });
  assert.deepEqual(store.recentFoods(50), []);
  assert.equal(store.phoneRecentIsComplete(), false);
});

test('a row shows the current library copy of the food, not the one the day was read with', () => {
  const { store } = makeStore(
    { [day2]: [log(1, 11, 'Oats', day2, `${day2}T01:00:00.000Z`)] },
    { foods: [food(11, 'Rolled Oats')] },
  );
  assert.deepEqual(names(store.recentFoods(50)), ['Rolled Oats']);
});

test('the Recent tab reads the phone first and asks the server only when the phone holds no logs', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/features/nutrition/components/FoodSearchPanel.tsx', import.meta.url), 'utf8');
  assert.match(src, /tab === 'recent' && !phoneHoldsLogs/);
  assert.match(src, /phoneHoldsLogs\s*\n?\s*\? phoneRecent/);
});
