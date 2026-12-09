// #4427: one logged food re-reads only what is on screen, and only once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { nutritionChangeRelay } from '../src/features/nutrition/data/nutrition-changes.ts';
import {
  foodSchema,
  mealTypeSchema,
  scaledLog,
} from '../src/features/nutrition/data/models.ts';
import {
  WorkoutResources,
  type ResourceSpec,
} from '../src/features/workouts/data/WorkoutResources.ts';

const date = '2026-10-11';
const now = () => Date.parse(date + 'T03:00:00Z');
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mealType = mealTypeSchema.parse({
  id: id(100),
  name: 'Lunch',
  emoji: '🥗',
  sortOrder: 0,
  timeStartHour: 11,
  timeEndHour: 15,
  required: true,
  remindersEnabled: false,
});
const rice = foodSchema.parse({
  id: id(101),
  name: 'Rice',
  source: 'manual',
  servingSizeG: 100,
  calories: 130,
  proteinG: 2,
  carbsG: 29,
  fatG: 1,
});

const energy = (day: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/energy-balance',
  query: { date: day },
  schema: z.unknown(),
});
const search = (q: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/food-search',
  query: { q, region: 'AU' },
  schema: z.unknown(),
});
const library = (q: string): ResourceSpec<unknown> => ({
  path: '/api/nutrition/food-items',
  query: { q },
  schema: z.unknown(),
});
const readKey = (path: string, query?: Record<string, string>) =>
  path + (query ? '?' + new URLSearchParams(query).toString() : '');

function setup() {
  const disk = new Map<string, string>();
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => void disk.set(key, value),
    remove: async (key: string) => void disk.delete(key),
  };
  const reads = new Map<string, number>();
  const foods = [rice];
  const logs: ReturnType<typeof scaledLog>[] = [];
  const choices = new Map<string, unknown>();
  let pushes = 0;
  // Held until released: the food-log read `hold` names.
  let gate: Promise<void> | null = null;
  // Held until released: the upload of a queued change.
  let pushGate: Promise<void> | null = null;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      const key = readKey(path, query);
      reads.set(key, (reads.get(key) ?? 0) + 1);
      if (path.endsWith('food-logs')) {
        const snapshot = logs.slice();
        if (gate) {
          await gate;
        }
        return snapshot;
      }
      return path.endsWith('meal-types')
        ? [mealType]
        : path.endsWith('/food-items') && !query
          ? foods.slice()
          : path.endsWith('meal-statuses')
            ? {
                date: query?.date ?? date,
                statuses: [...choices.values()].filter(
                  (c) => (c as { date: string }).date === (query?.date ?? date),
                ),
              }
            : path.endsWith('targets')
              ? {}
              : path.endsWith('day-checkin')
                ? null
                : path.endsWith('/api/supplements')
                  ? []
                  : path.endsWith('plan-meal-answers')
                    ? { answers: [] }
                    : path.includes('energy-balance') || path.includes('food-search')
                      ? { ok: true }
                      : [];
    },
    post: async (path: string, body: unknown) => {
      if (path.endsWith('meal-statuses')) {
        const choice = body as { date: string; mealTypeId: string };
        choices.set(`${choice.date}:${choice.mealTypeId}`, choice);
        return { success: true };
      }
      if (pushGate) {
        await pushGate;
      }
      pushes++;
      const op = (
        body as {
          mutations: { domain: string; date: string; payload: Record<string, unknown> }[];
        }
      ).mutations[0];
      if (op.domain === 'food_items') {
        foods.push(foodSchema.parse(op.payload));
      }
      if (op.domain === 'food_logs') {
        logs.push(
          scaledLog(foods.find((x) => x.id === op.payload.foodItemId)!, {
            ...op.payload,
            date: op.date,
          } as Parameters<typeof scaledLog>[1]),
        );
      }
      return { processed: 1, errors: [] };
    },
  };
  // The relay's timer is held by hand so a test decides when the trailing debounce elapses.
  const timers = { handle: 0, run: null as null | (() => void) };
  const resources = new WorkoutResources(storage, connection as never, now);
  let settling: Promise<unknown> = Promise.resolve();
  const relay = nutritionChangeRelay(
    {
      invalidate: (paths, keep) => resources.invalidate(paths, keep),
      refreshVisible: () => (settling = resources.refreshVisible()),
    },
    400,
    {
      set: (run) => {
        timers.run = run;
        return ++timers.handle;
      },
      clear: () => {
        timers.run = null;
      },
    },
  );
  const store = new NutritionStore(storage, connection as never, (() => {
    let n = 1;
    return () => id(n++);
  })(), relay.notify, now);
  return {
    resources,
    store,
    relay,
    reads,
    logs,
    foods,
    timers,
    pushes: () => pushes,
    holdPush: (promise: Promise<void> | null) => void (pushGate = promise),
    hold: (promise: Promise<void> | null) => void (gate = promise),
    settle: async () => {
      timers.run?.();
      await settling;
    },
    async open() {
      await store.initialize();
      await store.refresh('mealTypes', date);
      await store.refresh('foods', date);
      await store.refresh('logs', date);
    },
    count: (path: string, query?: Record<string, string>) => reads.get(readKey(path, query)) ?? 0,
    total: () => [...reads.values()].reduce((a, b) => a + b, 0),
  };
}

// One session shape: today's energy on screen, `past` older days and `terms` search terms opened
// earlier and left. Returns the reads a single logged food caused.
async function loggedFoodReads(past: number, terms: number) {
  const t = setup();
  await t.open();
  const days = Array.from({ length: past }, (_, n) => `2026-10-${String(10 - n).padStart(2, '0')}`);
  const specs = [
    energy(date),
    ...days.map(energy),
    ...Array.from({ length: terms }, (_, n) => search(`term${n}`)),
    ...Array.from({ length: terms }, (_, n) => library(`term${n}`)),
  ];
  for (const spec of specs) {
    await t.resources.load(spec);
  }
  // Only today's energy has a reader on screen.
  const release = t.resources.watch(energy(date));
  t.reads.clear();
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  await t.store.sync();
  await t.settle();
  const result = {
    today: t.count('/api/nutrition/energy-balance', { date }),
    past: days.reduce(
      (sum, day) => sum + t.count('/api/nutrition/energy-balance', { date: day }),
      0,
    ),
    search: Array.from({ length: terms }, (_, n) =>
      t.count('/api/nutrition/food-search', { q: `term${n}`, region: 'AU' }),
    ).reduce((a, b) => a + b, 0),
    library: Array.from({ length: terms }, (_, n) =>
      t.count('/api/nutrition/food-items', { q: `term${n}` }),
    ).reduce((a, b) => a + b, 0),
    total: t.total(),
  };
  release();
  t.store.cancel();
  t.resources.cancel();
  return result;
}

test('one logged food reads today once and leaves old days and old searches alone', async () => {
  const r = await loggedFoodReads(1, 1);
  assert.equal(r.past, 0);
  assert.equal(r.search, 0);
  assert.equal(r.library, 0);
  assert.equal(r.today, 1);
});

test('reads per logged food do not grow with the views held', async () => {
  const small = await loggedFoodReads(1, 1);
  const large = await loggedFoodReads(9, 6);
  assert.equal(large.total, small.total);
  assert.equal(large.past + large.search + large.library, 0);
});

test('nothing is re-read before the server holds the food', async () => {
  const t = setup();
  await t.open();
  await t.resources.load(energy(date));
  const release = t.resources.watch(energy(date));
  t.reads.clear();
  // Held at the push: the food is queued and shown from the overlay, the server has nothing yet.
  let release2 = () => {};
  t.holdPush(new Promise<void>((resolve) => (release2 = resolve)));
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  for (let tick = 0; tick < 5; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(t.timers.run, null);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 0);
  release2();
  await t.store.sync();
  assert.ok(t.timers.run, 'the confirmed food is announced');
  release();
});

test('an entry expired while unmounted loads when it is next mounted', async () => {
  const t = setup();
  await t.open();
  const past = energy('2026-10-05');
  await t.resources.load(past);
  t.resources.invalidate(['/api/nutrition']);
  t.reads.clear();
  await t.resources.refreshVisible();
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 0);
  // The reader mounts: the hook registers it and loads it, and the expired copy is read again.
  const release = t.resources.watch(past);
  await t.resources.load(past);
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 1);
  // Once it unmounts it is left alone again.
  release();
  t.resources.invalidate(['/api/nutrition']);
  await t.resources.refreshVisible();
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-05' }), 1);
});

test('a manual refresh still reads every mounted view, not unmounted ones', async () => {
  const t = setup();
  await t.open();
  const mounted = energy(date);
  const gone = energy('2026-10-04');
  await t.resources.load(mounted);
  await t.resources.load(gone);
  const release = t.resources.watch(mounted);
  t.reads.clear();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
  assert.equal(t.count('/api/nutrition/energy-balance', { date: '2026-10-04' }), 0);
  release();
});

test('a view with two readers stays watched until both are gone', async () => {
  const t = setup();
  const spec = energy(date);
  await t.resources.load(spec);
  const a = t.resources.watch(spec);
  const b = t.resources.watch(spec);
  a();
  a();
  t.reads.clear();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
  b();
  await t.resources.refreshVisible(true);
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
});

test('a new saved food still refreshes a mounted food list, and a logged food does not', async () => {
  const t = setup();
  await t.open();
  const list = library('ri');
  await t.resources.load(list);
  const release = t.resources.watch(list);
  t.reads.clear();
  await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  await t.store.sync();
  await t.settle();
  assert.equal(t.count('/api/nutrition/food-items', { q: 'ri' }), 0);
  const created = { ...rice, id: undefined, name: 'Rice, brown', quantityMultiplier: 1 };
  await t.store.logFoods([created], date, mealType.id);
  await t.store.sync();
  await t.settle();
  assert.equal(t.count('/api/nutrition/food-items', { q: 'ri' }), 1);
  release();
});

test('the last change always fires, and a pending one runs when the app goes to the background', async () => {
  const t = setup();
  await t.open();
  const spec = energy(date);
  await t.resources.load(spec);
  const release = t.resources.watch(spec);
  t.reads.clear();
  t.relay.notify();
  t.relay.notify();
  t.relay.notify();
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 0);
  t.relay.flush();
  await t.resources.refreshVisible();
  assert.equal(t.count('/api/nutrition/energy-balance', { date }), 1);
  t.relay.flush();
  assert.equal(t.timers.run, null);
  release();
});
