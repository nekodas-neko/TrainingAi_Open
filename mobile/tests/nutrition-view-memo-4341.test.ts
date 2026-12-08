// #4341: the nutrition view is built once per date for an unchanged state, and any input change
// gives a fresh, correct view.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import * as nutritionStore from '../src/features/nutrition/data/NutritionStore.ts';
import type { NutritionState } from '../src/features/nutrition/data/NutritionStore.ts';

// Namespace import: a name this change adds must fail its own test on `main`, not the whole file.
const { NutritionStore, emptyNutrition } = nutritionStore;

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = '2026-03-02';
function makeStore() {
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
  } as unknown as AccountConnection;
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const store = new NutritionStore(storage, connection, () => id(1));
  const publish = (patch: Partial<NutritionState>) =>
    (store as unknown as { publish: (p: Partial<NutritionState>) => void }).publish(patch);
  return { store, publish };
}
const food = (n: number, name: string) => ({
  id: id(n),
  name,
  source: 'manual',
  servingSizeG: 100,
  calories: 100 + n,
  proteinG: 1,
  carbsG: 1,
  fatG: 1,
});
const mealType = (n: number, sortOrder: number) => ({
  id: id(n),
  name: `Meal ${n}`,
  emoji: 'x',
  sortOrder,
  timeStartHour: 6,
  timeEndHour: 10,
  remindersEnabled: false,
  required: false,
});

test('view: the same state gives the same object, and unrelated publishes keep it', () => {
  const { store, publish } = makeStore();
  const first = store.view(day);
  assert.equal(store.view(day), first);
  publish({ syncing: true });
  publish({ loading: ['x'] });
  assert.equal(store.view(day), first, 'syncing and loading are not inputs');
  assert.notEqual(store.view('2026-03-03'), first, 'another date is its own view');
});

test('view: a changed data, queue, http queue, loaded list or denial gives a fresh correct view', () => {
  const { store, publish } = makeStore();
  const base = store.view(day);
  assert.deepEqual(base.mealTypes, []);

  publish({ data: { ...emptyNutrition.data, mealTypes: [mealType(2, 2), mealType(3, 1)] } } as never);
  const afterData = store.view(day);
  assert.notEqual(afterData, base);
  assert.deepEqual(
    afterData.mealTypes.map((m) => m.id),
    [id(3), id(2)],
  );
  assert.equal(afterData.totals, null);

  publish({ loaded: ['logs:' + day] });
  const afterLoaded = store.view(day);
  assert.notEqual(afterLoaded, afterData);
  assert.notEqual(afterLoaded.totals, null);

  publish({
    operations: [
      { id: id(9), domain: 'food_items', date: day, payload: food(5, 'Oats') },
    ] as never,
  });
  const afterOps = store.view(day);
  assert.notEqual(afterOps, afterLoaded);
  assert.deepEqual(
    afterOps.foods.map((f) => f.name),
    ['Oats'],
  );

  publish({
    http: [{ id: id(10), kind: 'targets', date: day, payload: { calories: 2222 } }] as never,
  });
  const afterHttp = store.view(day);
  assert.notEqual(afterHttp, afterOps);
  assert.equal(afterHttp.targets.calories, 2222);

  publish({ denied: true });
  const denied = store.view(day);
  assert.notEqual(denied, afterHttp);
  assert.deepEqual(denied.foods, []);
  publish({ denied: false });
  assert.deepEqual(
    store.view(day).foods.map((f) => f.name),
    ['Oats'],
  );
});

test('sortedMealTypesOf: a stable ordered list until the stored list changes', () => {
  const sortedMealTypesOf = nutritionStore.sortedMealTypesOf;
  const data = { ...emptyNutrition.data, mealTypes: [mealType(2, 2), mealType(3, 1)] };
  const state = { ...emptyNutrition, data } as NutritionState;
  const first = sortedMealTypesOf(state);
  assert.deepEqual(
    first.map((m) => m.id),
    [id(3), id(2)],
  );
  assert.equal(sortedMealTypesOf({ ...state, syncing: true }), first);
  const changed = sortedMealTypesOf({
    ...state,
    data: { ...data, mealTypes: [mealType(2, 1), mealType(3, 2)] },
  });
  assert.notEqual(changed, first);
  assert.deepEqual(
    changed.map((m) => m.id),
    [id(2), id(3)],
  );
});

test('view: the cache holds eight dates; a ninth evicts the oldest, and every view is right', () => {
  const { store, publish } = makeStore();
  publish({
    loaded: Array.from({ length: 9 }, (_, i) => `logs:2026-03-0${i + 1}`),
    operations: [{ id: id(9), domain: 'food_items', date: '2026-03-01', payload: food(5, 'Oats') }] as never,
  });
  const dates = Array.from({ length: 9 }, (_, i) => `2026-03-0${i + 1}`);
  const views = dates.slice(0, 8).map((d) => store.view(d));
  dates.slice(0, 8).forEach((d, i) => assert.equal(store.view(d), views[i], 'eight dates are all kept'));
  const ninth = store.view(dates[8]);
  assert.equal(store.view(dates[8]), ninth);
  assert.equal(store.view(dates[1]), views[1], 'the second is still cached');
  const rebuilt = store.view(dates[0]);
  assert.notEqual(rebuilt, views[0], 'the oldest was evicted');
  assert.deepEqual(rebuilt, views[0], 'and rebuilds to the same content');
  assert.deepEqual(rebuilt.foods.map((f) => f.name), ['Oats']);
});
