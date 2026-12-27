import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import {
  foodSchema,
  mealSchema,
  mealTypeSchema,
  supplementSchema,
  scaledLog,
} from '../src/features/nutrition/data/models.ts';

// #5265. The server takes a change and the web or another phone changes the same row before this
// phone reads it back. `overtake` is what the other one did.
const date = '2026-10-11';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const planMeal = id(700);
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
const food = foodSchema.parse({
  id: id(101),
  name: 'Rice',
  source: 'manual',
  servingSizeG: 100,
  calories: 130,
  proteinG: 2,
  carbsG: 29,
  fatG: 1,
});
const meal = (servings: number) =>
  mealSchema.parse({
    id: id(150),
    name: 'Bowl',
    servings,
    items: [{ foodItemId: food.id, quantityMultiplier: 1, foodItem: food }],
    totals: { calories: 130, proteinG: 2, carbsG: 29, fatG: 1 },
  });
const tablet = (over: Record<string, unknown> = {}) =>
  supplementSchema.parse({
    id: id(160),
    name: 'Test tablet',
    dose: null,
    defaultAmount: 1,
    unit: 'mg',
    active: true,
    sortOrder: 0,
    reminderEnabled: false,
    reminderTime: null,
    loggedToday: false,
    ...over,
  });
const dose = (amount: number) => ({
  loggedToday: true,
  loggedDose: { amount, unit: 'mg', doseText: null },
});

async function fixture() {
  const server = {
    foods: [food],
    meals: [meal(1)],
    supplements: [tablet()],
    checkin: null as Record<string, unknown> | null,
    answers: [] as Record<string, unknown>[],
    logs: [] as unknown[],
  };
  const disk = new Map<string, string>();
  let seq = 1;
  let clock = Date.parse(date + 'T03:00:00Z');
  let reads = true;
  let overtake: (() => void) | null = null;
  const store = new NutritionStore(
    {
      get: async (key) => disk.get(key) ?? null,
      set: async (key, value) => void disk.set(key, value),
      remove: async (key) => void disk.delete(key),
    },
    {
      origin: 'https://example.com',
      userId: 'one',
      timezone: 'Australia/Brisbane',
      get: async (path: string): Promise<unknown> => {
        if (!reads) throw new Error('offline');
        return structuredClone(
          path.endsWith('meal-types')
            ? [mealType]
            : path.endsWith('food-items')
              ? server.foods
              : path.endsWith('saved-meals')
                ? server.meals
                : path.endsWith('/api/supplements')
                  ? server.supplements
                  : path.endsWith('day-checkin')
                    ? server.checkin
                    : path.endsWith('plan-meal-answers')
                      ? { answers: server.answers }
                      : path.endsWith('food-logs')
                        ? server.logs
                        : path.endsWith('meal-statuses')
                        ? { date, statuses: [] }
                        : path.endsWith('targets')
                          ? {}
                          : [],
        );
      },
      post: async (_path: string, body: unknown) => {
        const { mutations } = body as { mutations: unknown[] };
        overtake?.();
        overtake = null;
        return { processed: mutations.length, errors: [] };
      },
    },
    () => id(seq++),
    () => {},
    () => clock,
  );
  await store.initialize();
  for (const kind of ['mealTypes', 'foods', 'meals', 'supplements', 'checkin', 'answers'] as const) {
    await store.refresh(kind, date, true);
  }
  return {
    server,
    store,
    overtake: (change: () => void) => (overtake = change),
    reads: (on: boolean) => (reads = on),
    // Past every back-off, often enough for a change to be given up on.
    settle: async () => {
      for (let n = 0; n < 7; n++) {
        clock += 3_600_000;
        await store.sync().catch(() => {});
      }
    },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
type Case = {
  name: string;
  change: (f: Fixture) => Promise<unknown>;
  // The row another writer left, unlike both this change and what was there before it.
  later: (f: Fixture) => void;
  // The row as this phone held it before the change.
  seed?: (f: Fixture) => void;
};

const supplementEdit = (f: Fixture) =>
  f.store.enqueue([
    {
      domain: 'supplements',
      date,
      payload: {
        id: id(160),
        name: 'Test tablet',
        defaultAmount: 2,
        unit: 'mg',
        reminderEnabled: false,
        sortOrder: 0,
        active: true,
      },
    },
  ]);
const evening = (journal: string) => ({ phase: 'evening', journal });
const cases: Case[] = [
  {
    name: 'a new food item',
    change: (f) =>
      f.store.enqueue([
        { domain: 'food_items', date, payload: { ...food, id: id(102), name: 'Oats' } },
      ]),
    later: (f) => f.server.foods.push({ ...food, id: id(102), name: 'Oats', calories: 390 }),
  },
  {
    name: 'a saved meal',
    change: (f) =>
      f.store.saveMeal(
        {
          id: id(150),
          name: 'Bowl',
          servings: 2,
          items: [{ foodItemId: id(101), quantityMultiplier: 1 }],
        },
        date,
      ),
    later: (f) => (f.server.meals = [meal(4)]),
  },
  {
    name: 'a supplement',
    change: supplementEdit,
    later: (f) => (f.server.supplements = [tablet({ defaultAmount: 5 })]),
  },
  {
    name: 'a tick of today',
    change: (f) => f.store.logSupplement(f.store.view(date).supplements[0], date),
    later: (f) => (f.server.supplements = [tablet(dose(3))]),
  },
  {
    name: 'an untick of today',
    seed: (f) => (f.server.supplements = [tablet(dose(1))]),
    change: (f) => f.store.logSupplement(f.store.view(date).supplements[0], date),
    later: (f) => (f.server.supplements = [tablet(dose(3))]),
  },
  {
    name: 'a day check-in',
    seed: (f) => (f.server.checkin = evening('first')),
    change: (f) =>
      f.store.enqueue([{ domain: 'day_checkins', date, payload: evening('mine') }]),
    later: (f) => (f.server.checkin = evening('theirs')),
  },
  {
    name: 'a first day check-in',
    change: (f) =>
      f.store.enqueue([{ domain: 'day_checkins', date, payload: evening('mine') }]),
    later: (f) => (f.server.checkin = evening('theirs')),
  },
  {
    name: 'a plan-meal answer',
    change: (f) =>
      f.store.enqueue([
        {
          domain: 'plan_meal_answers',
          date,
          payload: { planMealId: planMeal, logDate: date, answer: 'ate' },
        },
      ]),
    later: (f) =>
      (f.server.answers = [{ planMealId: planMeal, logDate: date, answer: 'skipped' }]),
  },
  {
    name: 'a removed plan-meal answer given again',
    seed: (f) => (f.server.answers = [{ planMealId: planMeal, logDate: date, answer: 'ate' }]),
    change: (f) =>
      f.store.enqueue([
        {
          domain: 'plan_meal_answers',
          date,
          payload: { planMealId: planMeal, logDate: date, deleted: true },
        },
      ]),
    later: (f) =>
      (f.server.answers = [{ planMealId: planMeal, logDate: date, answer: 'skipped' }]),
  },
];

async function start(c: Case) {
  const f = await fixture();
  if (c.seed) {
    c.seed(f);
    for (const kind of ['supplements', 'checkin', 'answers'] as const) {
      await f.store.refresh(kind, date, true);
    }
  }
  return f;
}
const errors = (f: Fixture) => f.store.failed().map((item) => item.error);

for (const c of cases) {
  test(`${c.name} overtaken before its read-back is settled (#5265)`, async () => {
    const f = await start(c);
    f.overtake(() => c.later(f));
    await c.change(f);
    await f.settle();
    assert.deepEqual(errors(f), [], 'nothing in Sync health');
    assert.equal(f.store.getSnapshot().operations.length, 0, 'nothing left queued');
  });
  // The push is answered and the row read back is the one from before: a stale read.
  test(`${c.name} the read-back still shows as before is not settled (#5265)`, async () => {
    const f = await start(c);
    await c.change(f);
    await f.settle();
    assert.equal(f.store.getSnapshot().operations.length, 1, 'still held');
  });
  test(`${c.name} whose read-back failed is not settled (#5265)`, async () => {
    const f = await start(c);
    f.overtake(() => {
      c.later(f);
      f.reads(false);
    });
    await c.change(f);
    await f.settle();
    assert.equal(f.store.getSnapshot().operations.length, 1, 'still waiting for its read-back');
    f.reads(true);
    await f.settle();
    assert.equal(f.store.getSnapshot().operations.length, 0);
  });
}

// Deleted on the web or another phone between the push and the read-back: the later change.
const held = (meal: string) => ({ planMealId: planMeal, logDate: date, answer: meal });
const log = scaledLog(food, {
  id: id(170),
  date,
  mealTypeId: mealType.id,
  foodItemId: food.id,
  quantityMultiplier: 1,
  loggedAt: date + 'T02:00:00Z',
} as Parameters<typeof scaledLog>[1]);
const gone: Case[] = [
  { ...cases[1], later: (f) => (f.server.meals = []) },
  { ...cases[2], later: (f) => (f.server.supplements = []) },
  {
    name: 'a plan decline',
    seed: (f) => (f.server.answers = [held('estimated')]),
    change: (f) =>
      f.store.enqueue([{ domain: 'plan_meal_answers', date, payload: held('no') }]),
    later: (f) => (f.server.answers = []),
  },
  {
    name: 'a food-log edit',
    seed: (f) => (f.server.logs = [log]),
    change: (f) => f.store.editLog(f.store.view(date).logs[0], 2),
    later: (f) => (f.server.logs = []),
  },
];

for (const c of gone) {
  test(`${c.name} deleted before its read-back is settled (#5265)`, async () => {
    const f = await start(c);
    await f.store.refresh('logs', date, true);
    f.overtake(() => c.later(f));
    await c.change(f);
    await f.settle();
    assert.deepEqual(errors(f), [], 'nothing in Sync health');
    assert.equal(f.store.getSnapshot().operations.length, 0, 'nothing left queued');
  });
}

test('a new row deleted before its read-back stays listed (#5265)', async () => {
  const f = await fixture();
  f.overtake(() => (f.server.answers = []));
  await f.store.enqueue([{ domain: 'plan_meal_answers', date, payload: held('no') }]);
  await f.settle();
  assert.equal(f.store.getSnapshot().operations.length, 1);
});
