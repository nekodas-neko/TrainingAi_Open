import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NutritionStore,
  ROW_KEYS,
  domainSchema,
  rowKeyOf,
  assertSameAnswerDate,
  emptyNutrition,
  nutritionView,
} from '../src/features/nutrition/data/NutritionStore.ts';
import {
  scaledLog,
  foodSchema,
  mealTypeSchema,
  supplementSchema,
  mealSchema,
} from '../src/features/nutrition/data/models.ts';
import {
  ingredientItems,
  scanRecipe,
  recipeTotals,
} from '../src/features/nutrition/data/recipes.ts';
import { mealLabelArtwork } from '../src/features/nutrition/data/meal-label.ts';
import { recordedIntakeOf } from '../src/features/nutrition/data/recorded-intake.ts';
import { nutritionEnergyModel } from '../src/features/nutrition/data/energy-model.ts';
import { loggedAverage, weekWithToday } from '../src/features/nutrition/data/weekly-today.ts';
import { decodeMealLabelScan } from '@trainingai/shared/nutrition/label-payload';
import { calibrationProgress } from '@trainingai/shared/nutrition/calibration-progress';
import {
  confirmedCreate,
  UnconfirmedCreate,
} from '../src/features/nutrition/data/confirmed-create.ts';
import { SAVED_MEAL_DELETED_WARNING } from '@trainingai/shared/errors';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { ApiError } from '../src/features/account/api/client.ts';
const date = '2026-10-11';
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
function fixture() {
  const disk = new Map<string, string>();
  let seq = 1;
  let online = true;
  let lost = false;
  let readFails = false;
  let diskFails = false;
  const foods = [food];
  const logs: ReturnType<typeof scaledLog>[] = [];
  const mealChoices = new Map<
    string,
    { date: string; mealTypeId: string; skipped: boolean; decisionId: string }
  >();
  const mealTypes = [mealType];
  const supplements: ReturnType<typeof supplementSchema.parse>[] = [];
  const completions = new Map<string, string>();
  const applied = new Set<string>();
  const sent: { id: string; domain: string; date: string; payload: Record<string, unknown> }[] =
    [];
  // #3638: a push the server refuses for good, and a log it takes but its day read never lists.
  const refused = new Set<string>();
  let pushes = 0;
  const hidden = new Set<string>();
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (diskFails) {
        throw new Error('disk full');
      }
      disk.set(key, value);
    },
    remove: async (key: string) => {
      disk.delete(key);
    },
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      if (!online || readFails) {
        throw new Error('offline');
      }
      return path.endsWith('meal-types')
        ? mealTypes.slice()
        : path.endsWith('food-items')
          ? foods.slice()
          : path.endsWith('food-logs')
            ? logs.filter((log) => !hidden.has(log.id))
            : path.endsWith('targets')
              ? {}
              : path.endsWith('day-checkin')
                ? completions.has(query?.date ?? date)
                  ? { foodLoggingCompletedAt: completions.get(query?.date ?? date) }
                  : null
              : path.endsWith('/api/supplements')
                ? supplements.slice()
              : path.endsWith('plan-meal-answers')
                ? { answers: [] }
                : path.endsWith('meal-statuses')
                  ? {
                      date: query?.date ?? date,
                      statuses: [...mealChoices.values()].filter(
                        (choice) => choice.date === (query?.date ?? date),
                      ),
                    }
                  : [];
    },
    post: async (_path: string, body: unknown) => {
      if (!online) {
        throw new Error('offline');
      }
      if (_path.endsWith('meal-statuses')) {
        const choice = body as {
          date: string;
          mealTypeId: string;
          skipped: boolean;
          decisionId: string;
        };
        mealChoices.set(`${choice.date}:${choice.mealTypeId}`, choice);
        return { success: true };
      }
      if (_path.endsWith('food-logging-complete')) {
        const mark = body as { date: string; complete: boolean };
        if (mark.complete) {
          completions.set(mark.date, '2026-10-11T09:30:00.000Z');
        } else {
          completions.delete(mark.date);
        }
        return { date: mark.date, complete: mark.complete };
      }
      pushes++;
      const errors: { id: string; domain: string; date: string; error: string }[] = [];
      let processed = 0;
      for (const op of (body as { mutations: typeof sent }).mutations) {
      sent.push(op);
      if (
        refused.has(String(op.payload.id)) ||
        refused.has(`${op.domain}:${String(op.payload.supplementId)}:${op.date}`) ||
        refused.has(`${op.domain}:${op.date}`)
      ) {
        errors.push({ id: op.id, domain: op.domain, date: op.date, error: 'FK ownership check failed' });
        continue;
      }
      processed++;
      if (!applied.has(op.id)) {
        applied.add(op.id);
        if (op.domain === 'supplement_logs') {
          const row = supplements.find((x) => x.id === op.payload.supplementId);
          if (row) {
            row.loggedToday = !op.payload.deleted;
            row.loggedDose = op.payload.deleted
              ? null
              : {
                  amount: op.payload.amount as number,
                  unit: op.payload.unit as string,
                  doseText: (op.payload.doseText as string | null) ?? null,
                };
          }
        }
        if (op.domain === 'food_items') {
          foods.push(foodSchema.parse(op.payload));
        }
        if (op.domain === 'food_logs') {
          const found = logs.findIndex((x) => x.id === op.payload.id);
          if (found >= 0) {
            logs.splice(found, 1);
          }
          if (!op.payload.deleted) {
            logs.push(
              scaledLog(foods.find((x) => x.id === op.payload.foodItemId)!, {
                ...op.payload,
                date: op.date,
              } as Parameters<typeof scaledLog>[1]),
            );
          }
        }
      }
      }
      if (lost) {
        lost = false;
        throw new Error('reply lost');
      }
      return { processed, errors };
    },
  };
  let clock = Date.parse(date + 'T03:00:00Z');
  const make = () =>
    new NutritionStore(
      storage,
      connection,
      () => id(seq++),
      () => {},
      () => clock,
    );
  return {
    // Moves the phone's clock on, past a refused change's back-off.
    later: (ms = 40 * 60_000) => void (clock += ms),
    disk,
    storage,
    connection,
    foods,
    mealTypes,
    supplements,
    completions,
    logs,
    sent,
    make,
    online: (v: boolean) => {
      online = v;
    },
    lost: () => {
      lost = true;
    },
    failRead: (v: boolean) => {
      readFails = v;
    },
    failDisk: (v: boolean) => {
      diskFails = v;
    },
    refused,
    hidden,
    pushes: () => pushes,
  };
}
async function ready(f: ReturnType<typeof fixture>) {
  const store = f.make();
  await store.initialize();
  await store.refresh('mealTypes', date);
  await store.refresh('logs', date);
  return store;
}
// #3756: the energy card and the weekly chart's bar for today read one figure.
test('a food logged on the phone and not yet synced moves the card and today\'s bar', async () => {
  const f = fixture();
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, id: undefined, quantityMultiplier: 1.5 }], date, mealType.id);
  await store.sync();
  assert.equal(f.logs.length, 0);
  const snapshot = store.getSnapshot();
  const view = store.view(date);
  const pending = snapshot.operations.some((x) => x.date === date && x.domain === 'food_logs');
  assert.equal(pending, true);
  // The server has not seen the food: its balance and its weekly summary still say 400 kcal.
  const balance = { loggedIntakeKcal: 400, intakeKcal: 400, budgetKcal: 2000 };
  const week = [
    { date: '2026-10-10', calories: 1800, proteinG: 120, carbsG: 200, fatG: 60, logged: true },
    { date, calories: 400, proteinG: 20, carbsG: 40, fatG: 10, logged: true, isToday: true },
  ];
  const { intake } = recordedIntakeOf({ view, operations: snapshot.operations }, date, balance);
  const card = nutritionEnergyModel({
    totals: view.totals,
    recordedIntake: intake,
    budgetKcal: balance.budgetKcal,
    targets: {},
    scaledTargets: null,
  });
  const days = weekWithToday(week, {
    date,
    intake,
    totals: view.totals,
    recorded: view.logs.length > 0 || pending,
  });
  assert.equal(card.total?.calories, 195);
  assert.equal(days[1].calories, 195);
  assert.equal(days[1].proteinG, 3);
  assert.deepEqual(days[0], week[0]);
  assert.deepEqual(loggedAverage(days), { days: 2, average: 998 });
  store.cancel();
});
test('nutrition queues food before its log and survives reopening offline', async () => {
  const f = fixture();
  const store = await ready(f);
  f.online(false);
  await store.logFoods(
    [{ ...food, id: undefined, quantityMultiplier: 1.5 }],
    date,
    mealType.id,
  );
  await store.sync();
  assert.equal(store.view(date).logs.length, 1);
  assert.equal(store.getSnapshot().operations.length, 2);
  store.cancel();
  const restored = f.make();
  await restored.initialize();
  assert.equal(restored.view(date).totals?.calories, 195);
  f.online(true);
  await restored.sync();
  assert.equal(f.logs.length, 1);
  assert.equal(restored.getSnapshot().operations.length, 0);
  assert.deepEqual(
    f.sent.map((x) => x.domain),
    ['food_items', 'food_logs'],
  );
});

test('meal statuses default to unknown and skip choices survive reopening offline', async () => {
  const f = fixture();
  const store = await ready(f);
  assert.equal(store.view(date).mealStatuses[mealType.id], 'not_recorded');
  assert.equal(store.view(date).loggingComplete, false);
  f.online(false);
  await store.setMealSkipped(mealType.id, date, true);
  assert.equal(store.view(date).mealStatuses[mealType.id], 'skipped');
  store.cancel();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.view(date).mealStatuses[mealType.id], 'skipped');
  assert.equal(reopened.view('2026-10-12').mealStatuses[mealType.id], 'not_recorded');
  await reopened.setMealSkipped(mealType.id, date, false);
  assert.equal(reopened.view(date).mealStatuses[mealType.id], 'not_recorded');
  await reopened.sync();
  f.online(true);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().http.length, 0, reopened.getSnapshot().error ?? '');
});

test('recording after a skip clears it, and deleting the food returns the meal to unknown', async () => {
  const f = fixture();
  const store = await ready(f);
  f.online(false);
  await store.setMealSkipped(mealType.id, date, true);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  assert.equal(store.view(date).mealStatuses[mealType.id], 'recorded');
  await assert.rejects(store.setMealSkipped(mealType.id, date, true), /recorded food/);
  await store.removeLogs(store.view(date).logs);
  assert.equal(store.view(date).mealStatuses[mealType.id], 'not_recorded');
  await store.sync();
  f.online(true);
  await store.sync();
  assert.equal(store.getSnapshot().http.length, 0);
  assert.equal(store.view(date).mealStatuses[mealType.id], 'not_recorded');
});

test('an unknown breakfast keeps the day incomplete even when lunch is recorded', async () => {
  const f = fixture();
  const lunch = { ...mealType, id: id(101), name: 'Lunch', required: false };
  f.mealTypes.push(lunch);
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, lunch.id);
  assert.equal(store.view(date).loggingComplete, false);
  await store.setMealSkipped(mealType.id, date, true);
  assert.equal(store.view(date).loggingComplete, true);
  await store.setMealSkipped(mealType.id, date, false);
  assert.equal(store.view(date).loggingComplete, false);
});

test('a failed local save does not claim that the meal was skipped', async () => {
  const f = fixture();
  const store = await ready(f);
  f.failDisk(true);
  await assert.rejects(store.setMealSkipped(mealType.id, date, true));
  assert.equal(store.view(date).mealStatuses[mealType.id], 'not_recorded');
});

test('an older server retains meal choices locally without blocking other preference writes', async () => {
  const f = fixture();
  let targets: unknown = {};
  const store = new NutritionStore(
    f.storage,
    {
      ...f.connection,
      get: (path, query) =>
        path.endsWith('targets') ? Promise.resolve(targets) : f.connection.get(path, query),
      post: (path, body) =>
        path.endsWith('meal-statuses')
          ? Promise.reject(new ApiError(404))
          : f.connection.post(path, body),
      put: async (_path, body) => {
        targets = body;
        return body;
      },
    },
    (() => {
      let seq = 900;
      return () => id(seq++);
    })(),
  );
  await store.initialize();
  await store.refresh('mealTypes', date);
  await store.refresh('logs', date);
  await store.setMealSkipped(mealType.id, date, true);
  await store.queueHttp('targets', date, { proteinG: 80 });
  await store.sync();
  assert.equal(store.view(date).mealStatuses[mealType.id], 'skipped');
  assert.equal(store.view(date).targets.proteinG, 80);
  assert.equal(store.getSnapshot().http.length, 1);
  assert.equal(store.getSnapshot().http[0].kind, 'meal-status');
  assert.equal(store.getSnapshot().error, null);
});

test('unavailable meal-status syncing does not report an app failure or lose cached food logs', async () => {
  const f = fixture();
  const store = await ready(f);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  const get = f.connection.get;
  f.connection.get = (path, query) =>
    path.endsWith('meal-statuses')
      ? Promise.reject(new ApiError(404))
      : path.endsWith('targets')
        ? Promise.reject(new ApiError(502))
        : get(path, query);
  await store.refresh('targets', date, true);
  await store.refresh('mealStatuses', date, true);
  assert.equal(store.getSnapshot().errors[`mealStatuses:${date}`], undefined);
  assert.match(store.getSnapshot().errors.targets, /nutrition goals.*502/);
  assert.equal(store.view(date).logs.length, 1);
  assert.equal(store.getSnapshot().denied, false);
  await store.refresh('logs', date, true);
  assert.equal(store.view(date).logs.length, 1);
  f.connection.get = get;
  await store.refresh('mealStatuses', date, true);
  assert.equal(store.getSnapshot().errors[`mealStatuses:${date}`], undefined);
});

test('refresh failures identify the resource and service status while retaining saved goals', async () => {
  const f = fixture();
  const get = f.connection.get;
  f.connection.get = (path, query) =>
    path.endsWith('targets') ? Promise.resolve({ calories: 2000 }) : get(path, query);
  const store = await ready(f);
  await store.refresh('targets', date);
  f.connection.get = async () => {
    throw new ApiError(502);
  };
  await store.refresh('targets', date, true);
  assert.match(store.getSnapshot().errors.targets, /nutrition goals.*502/);
  assert.equal(store.view(date).targets.calories, 2000);
  f.connection.get = async () => ({ calories: 'unreadable' });
  await store.refresh('targets', date, true);
  assert.match(store.getSnapshot().errors.targets, /unreadable nutrition goals/);
  assert.equal(store.view(date).targets.calories, 2000);
});
test('lost replies replay stable mutation IDs without duplicating food logs', async () => {
  const f = fixture();
  const store = await ready(f);
  f.lost();
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 1);
  await store.sync();
  assert.equal(f.logs.length, 1);
  assert.equal(f.sent[0].id, f.sent[1].id);
  assert.equal(store.getSnapshot().operations.length, 0);
});
test('acknowledged upload is retained until canonical readback succeeds', async () => {
  const f = fixture();
  const store = await ready(f);
  f.failRead(true);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  assert.equal(store.getSnapshot().operations[0].acknowledged, true);
  assert.equal(f.sent.length, 1);
  f.failRead(false);
  await store.sync();
  assert.equal(f.sent.length, 1);
  assert.equal(store.getSnapshot().operations.length, 0);
});
test('failed local batch append publishes neither ingredients nor recipe', async () => {
  const f = fixture();
  const store = await ready(f);
  f.failDisk(true);
  await assert.rejects(
    store.saveMeal(
      {
        name: 'Rice bowl',
        servings: 2,
        items: [{ foodItemId: id(200), quantityMultiplier: 3 }],
      },
      date,
      [{ ...food, id: id(200), quantityMultiplier: 1 }],
    ),
  );
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.view(date).meals.length, 0);
});
test('group serving edits preserve occurrence and food identity', async () => {
  const f = fixture();
  const store = await ready(f);
  await store.logFoods(
    [
      { ...food, quantityMultiplier: 1 },
      { ...food, quantityMultiplier: 2 },
    ],
    date,
    mealType.id,
    { name: 'Rice bowl' },
  );
  await store.sync();
  const before = store.view(date).logs;
  f.online(false);
  await store.editGroup(before, 2, mealType.id);
  await store.sync();
  const after = store.view(date).logs;
  assert.deepEqual(
    after.map((x) => x.id),
    before.map((x) => x.id),
  );
  assert.equal(after[0].mealGroupId, before[0].mealGroupId);
  assert.equal(after[0].loggedAt, before[0].loggedAt);
  assert.equal(after[1].quantityMultiplier, 4);
});
test('an unknown food day never becomes a zero-calorie day', () => {
  assert.equal(nutritionView(emptyNutrition, date).totals, null);
  assert.equal(
    nutritionView({ ...emptyNutrition, loaded: ['logs:' + date] }, date).totals?.calories,
    0,
  );
});
test('unchecking a supplement removes only its manual contribution', () => {
  const supplement = supplementSchema.parse({
    id: id(120),
    name: 'Protein',
    dose: null,
    defaultAmount: 30,
    unit: 'g',
    active: true,
    sortOrder: 0,
    reminderEnabled: false,
    reminderTime: null,
    loggedToday: true,
    loggedDose: { amount: 30, unit: 'g', doseText: null },
    loggedAmount: { amount: 40, unit: 'g', contributions: 2 },
  });
  const state = {
    ...emptyNutrition,
    data: { ...emptyNutrition.data, supplementDate: date, supplements: [supplement] },
    operations: [
      {
        id: id(1),
        domain: 'supplement_logs' as const,
        date,
        payload: { supplementId: supplement.id, logDate: date, deleted: true },
        acknowledged: false,
      },
    ],
  };
  const view = nutritionView(state, date);
  assert.equal(view.supplements[0].loggedToday, false);
  assert.equal(view.supplements[0].loggedAmount?.amount, 10);
  assert.equal(view.supplements[0].loggedAmount?.contributions, 1);
});
test('wrong-account or corrupt saved records are preserved and cannot be overwritten', async () => {
  const f = fixture();
  f.disk.set('nutrition-records.v1', '{broken');
  const store = f.make();
  await store.initialize();
  assert.equal(store.getSnapshot().ready, false);
  await assert.rejects(store.enqueue([{ domain: 'food_items', date, payload: food }]));
  assert.equal(f.disk.get('nutrition-records.v1'), '{broken');
});
test('authorization denial hides cached nutrition and stops writes', async () => {
  const f = fixture();
  const store = await ready(f);
  f.connection.get = async () => {
    throw new ApiError(403, 'inactive_account', undefined, undefined, true);
  };
  await store.refresh('logs', date, true);
  assert.equal(store.getSnapshot().denied, true);
  assert.equal(store.view(date).mealTypes.length, 0);
  await assert.rejects(store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id));
});
test("a proxy's HTML 403 does not hide cached nutrition or stop writes", async () => {
  const f = fixture();
  const store = await ready(f);
  f.connection.get = async () => {
    throw new ApiError(403);
  };
  await store.refresh('logs', date, true);
  assert.equal(store.getSnapshot().denied, false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
});
test('food identity reuse preserves quantities and does not add duplicate library rows', async () => {
  const f = fixture();
  const store = await ready(f);
  await store.refresh('foods', date);
  await store.logFoods([{ ...food, id: undefined, quantityMultiplier: 2 }], date, mealType.id);
  await store.sync();
  assert.equal(f.foods.length, 1);
  assert.deepEqual(
    f.sent.map((x) => x.domain),
    ['food_logs'],
  );
  assert.equal(f.logs[0].foodItemId, food.id);
  assert.equal(f.logs[0].quantityMultiplier, 2);
});
test('recipe readback compares an unordered ingredient multiset and retains portion math', async () => {
  const f = fixture();
  const second = { ...food, id: id(201), name: 'Second food' };
  f.foods.push(second);
  let saved: ReturnType<typeof mealSchema.parse>[] = [];
  const originalGet = f.connection.get;
  const originalPost = f.connection.post;
  f.connection.get = async (path) => (path.endsWith('saved-meals') ? saved : originalGet(path));
  f.connection.post = async (path, body) => {
    const op = (body as { mutations: { payload: Record<string, unknown>; domain: string }[] })
      .mutations[0];
    if (op.domain === 'saved_meals') {
      const p = op.payload as {
        id: string;
        name: string;
        servings: number;
        items: { foodItemId: string; quantityMultiplier: number }[];
      };
      const items = p.items
        .slice()
        .reverse()
        .map((i) => ({ ...i, foodItem: f.foods.find((x) => x.id === i.foodItemId)! }));
      saved = [mealSchema.parse({ ...p, items, totals: recipeTotals(p.items, f.foods) })];
      return { processed: 1, errors: [] };
    }
    return originalPost(path, body);
  };
  const store = await ready(f);
  await store.refresh('foods', date);
  await store.saveMeal(
    {
      name: 'Rice meal',
      servings: 3,
      items: [
        { foodItemId: food.id, quantityMultiplier: 1.5 },
        { foodItemId: second.id, quantityMultiplier: 2 },
      ],
    },
    date,
  );
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.view(date).meals[0].servings, 3);
  assert.equal(store.view(date).meals[0].totals.calories, 455);
});
test('an imported recipe restores whole-batch ingredients from a per-serving scan', () => {
  const scan = {
    name: 'Rice recipe',
    servingSizeG: 100,
    calories: 130,
    proteinG: 2,
    carbsG: 29,
    fatG: 1,
    ingredients: [
      {
        name: 'Rice',
        weightG: 100,
        caloriesPer100g: 130,
        proteinPer100g: 2,
        carbsPer100g: 29,
        fatPer100g: 1,
      },
    ],
  };
  const draft = scanRecipe(scan, 4, () => id(200));
  assert.equal(draft.items[0].quantityMultiplier, 4);
  assert.equal(recipeTotals(draft.items, []).calories, 520);
  assert.equal(Number(draft.servings), 4);
});
test('tiny recipe ingredients remain writable without rounding their weight up to a gram', () => {
  const items = ingredientItems(
    [
      {
        name: 'Salt',
        weightG: 0.1,
        caloriesPer100g: 0,
        proteinPer100g: 0,
        carbsPer100g: 0,
        fatPer100g: 0,
      },
    ],
    1,
    () => id(200),
  );
  assert.ok(items[0].quantityMultiplier >= 0.01);
  assert.equal(items[0].quantityMultiplier * items[0].food!.servingSizeG, 0.1);
});
test('own-label and shared-recipe codes retain distinct contracts and per-portion figures', () => {
  const meal = mealSchema.parse({
    id: id(300),
    name: 'Rice recipe',
    servings: 4,
    items: [{ foodItemId: food.id, quantityMultiplier: 4, foodItem: food }],
    totals: { calories: 520, proteinG: 8, carbsG: 116, fatG: 4 },
  });
  const own = mealLabelArtwork(meal, 'inlineCentred');
  assert.deepEqual(decodeMealLabelScan(own.payload.text), { kind: 'meal-id', mealId: meal.id });
  assert.match(own.svg, />130<\/text>/);
  const shared = mealLabelArtwork(meal, 'share');
  const decoded = decodeMealLabelScan(shared.payload.text);
  assert.equal(decoded?.kind, 'shared-meal');
  if (decoded?.kind === 'shared-meal') {
    assert.equal(decoded.meal.servings, 4);
    assert.equal(
      decoded.meal.ingredients.reduce((sum, i) => sum + i.calories, 0),
      520,
    );
  }
  assert.ok(own.metrics.mmPerModule >= 0.49);
  assert.ok(shared.metrics.mmPerModule >= 0.49);
});
test('HTTP requests are validated before appending and completion dates cannot drift', async () => {
  const f = fixture();
  const store = await ready(f);
  await assert.rejects(store.queueHttp('targets', date, { calories: -100 }));
  await assert.rejects(
    store.queueHttp('complete', date, { date: '2026-10-12', complete: true }),
  );
  assert.equal(store.getSnapshot().http.length, 0);
});
test('a lost non-idempotent create response is recovered from the saved list without a second POST', async () => {
  const f = fixture();
  let rows: { id: string; name: string }[] = [];
  let posts = 0;
  const resources = new WorkoutResources(f.storage, {
    ...f.connection,
    post: async () => {
      posts++;
      rows.push({ id: id(200), name: 'Plan' });
      throw new Error('reply lost');
    },
  });
  const list = async () => rows;
  const match = (row: (typeof rows)[number], body: Record<string, unknown>) =>
    row.name === body.name;
  await assert.rejects(
    confirmedCreate(resources, '/api/nutrition/meal-plans', { name: 'Plan' }, list, match),
  );
  const recovered = await confirmedCreate(
    resources,
    '/api/nutrition/meal-plans',
    { name: 'Plan' },
    list,
    match,
  );
  assert.equal(recovered.id, id(200));
  assert.equal(posts, 1);
});
test('an uncertain create cannot silently re-POST when no canonical row is visible', async () => {
  const f = fixture();
  let posts = 0;
  const resources = new WorkoutResources(f.storage, {
    ...f.connection,
    post: async () => {
      posts++;
      throw new Error('offline');
    },
  });
  const save = () =>
    confirmedCreate(
      resources,
      '/api/nutrition/meal-plans',
      { name: 'Plan' },
      async () => [] as { id: string; name: string }[],
      () => true,
    );
  await assert.rejects(save());
  await assert.rejects(save(), UnconfirmedCreate);
  assert.equal(posts, 1);
});

test('food undo preserves the serving, eaten-at time and group through offline reopening', async () => {
  const f = fixture();
  const store = await ready(f);
  f.online(false);
  await store.logFoods(
    [
      { ...food, quantityMultiplier: 1.5 },
      { ...food, quantityMultiplier: 2 },
    ],
    date,
    mealType.id,
    { name: 'Rice meal' },
  );
  const original = store.view(date).logs;
  const recovery = original.map((log, i) => ({ ...log, id: id(500 + i) }));
  await store.removeLogs(original);
  assert.equal(store.view(date).logs.length, 0);
  await store.restoreLogs(recovery);
  assert.equal(store.view(date).totals?.calories, 455);
  assert.deepEqual(
    store
      .view(date)
      .logs.map((log) => [
        log.loggedAt,
        log.quantityMultiplier,
        log.mealGroupId,
        log.mealGroupName,
      ]),
    original.map((log) => [
      log.loggedAt,
      log.quantityMultiplier,
      log.mealGroupId,
      log.mealGroupName,
    ]),
  );
  store.cancel();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.view(date).logs.length, 2);
  f.online(true);
  f.lost();
  await reopened.sync();
  await reopened.sync();
  assert.equal(f.logs.length, 2);
  assert.deepEqual(f.logs.map((log) => log.id).sort(), recovery.map((log) => log.id).sort());
  assert.equal(reopened.getSnapshot().operations.length, 0);
  reopened.cancel();
});
test('a failed restoring write keeps the deletion durable and retry uses the same recovery identity', async () => {
  const f = fixture();
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  const original = store.view(date).logs;
  const recovery = [{ ...original[0], id: id(600) }];
  await store.removeLogs(original);
  f.failDisk(true);
  await assert.rejects(() => store.restoreLogs(recovery));
  assert.equal(store.view(date).logs.length, 0);
  f.failDisk(false);
  await store.restoreLogs(recovery);
  assert.equal(store.view(date).logs.length, 1);
  assert.equal(store.view(date).logs[0].id, id(600));
  store.cancel();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.view(date).logs[0].id, id(600));
  reopened.cancel();
});

test('marking a day finished shows at once, survives reopening offline and syncs its readback', async () => {
  const f = fixture();
  const store = await ready(f);
  await store.refresh('checkin', date);
  assert.equal(store.view(date).checkin, null);
  f.online(false);
  await store.queueHttp('complete', date, { date, complete: true });
  const pending = store.view(date).checkin as { foodLoggingCompletedAt?: unknown };
  assert.equal(pending.foodLoggingCompletedAt, 'pending');
  store.cancel();
  const reopened = f.make();
  await reopened.initialize();
  const restored = reopened.view(date).checkin as { foodLoggingCompletedAt?: unknown };
  assert.equal(restored.foodLoggingCompletedAt, 'pending');
  f.online(true);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().http.length, 0, reopened.getSnapshot().error ?? '');
  assert.equal(f.completions.has(date), true);
  const synced = reopened.view(date).checkin as { foodLoggingCompletedAt?: unknown };
  assert.equal(synced.foodLoggingCompletedAt, '2026-10-11T09:30:00.000Z');
  await reopened.queueHttp('complete', date, { date, complete: false });
  assert.equal(
    (reopened.view(date).checkin as { foodLoggingCompletedAt?: unknown }).foodLoggingCompletedAt,
    null,
  );
  await reopened.sync();
  assert.equal(f.completions.has(date), false);
});
test('one tap ticks a supplement offline, keeps it on reopening, syncs it and un-ticks it', async () => {
  const f = fixture();
  f.supplements.push(
    supplementSchema.parse({
      id: id(130),
      name: 'Creatine',
      dose: null,
      defaultAmount: 5,
      unit: 'g',
      active: true,
      sortOrder: 0,
      reminderEnabled: false,
      reminderTime: null,
      loggedToday: false,
    }),
  );
  const store = await ready(f);
  await store.refresh('supplements', date);
  const [creatine] = store.view(date).supplements;
  assert.equal(creatine.loggedToday, false);
  f.online(false);
  await store.logSupplement(creatine, date);
  assert.equal(store.view(date).supplements[0].loggedToday, true);
  store.cancel();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.view(date).supplements[0].loggedToday, true);
  f.online(true);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0, reopened.getSnapshot().error ?? '');
  assert.equal(f.supplements[0].loggedToday, true);
  assert.equal(reopened.view(date).supplements[0].loggedToday, true);
  const sentLog = f.sent.find((x) => x.domain === 'supplement_logs');
  assert.equal(sentLog?.payload.amount, 5);
  await reopened.logSupplement(reopened.view(date).supplements[0], date);
  assert.equal(reopened.view(date).supplements[0].loggedToday, false);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0, reopened.getSnapshot().error ?? '');
  assert.equal(f.supplements[0].loggedToday, false);
  assert.equal(f.sent.at(-1)?.payload.deleted, true);
});
test('the calibration counter says "1 more day" and stops at zero', () => {
  assert.equal(
    calibrationProgress(9, false, 10)?.detail,
    'days marked · 1 more day to calibrate your maintenance',
  );
  assert.equal(calibrationProgress(3, false, 10)?.count, '3 of 10');
  assert.equal(calibrationProgress(12, false, 10)?.remaining, 0);
  assert.equal(calibrationProgress(null, false), null);
});

// #3476. After a look-alike merge the phone's library drops the merged-away food and takes the
// keeper's new barcode, which the list route (live foods, 20 at most) cannot tell it.
test('a merged-away food leaves the library and the keeper brings its new barcode', async () => {
  const f = fixture();
  const extra = foodSchema.parse({ ...food, id: id(102), barcode: '9300675024235' });
  f.foods.push(extra);
  const store = await ready(f);
  await store.refresh('foods', date, true);
  assert.deepEqual(
    store.getSnapshot().data.foods.map((x) => x.id),
    [food.id, extra.id],
  );
  // The merge on the server: the extra is retired, the keeper takes its barcode.
  f.foods.splice(1, 1);
  const keeper = { ...food, barcode: '9300675024235' };
  const asked: (Record<string, string> | undefined)[] = [];
  const originalGet = f.connection.get;
  f.connection.get = async (path, query) => {
    if (!path.endsWith('/retired')) return originalGet(path, query);
    asked.push(query);
    return asked.length === 1
      ? { retired: [{ id: extra.id, deletedAt: '2026-10-11T02:00:00.000Z' }], keepers: [keeper], at: '2026-10-11T03:00:00.000Z' }
      : { retired: [], keepers: [], at: '2026-10-11T03:05:00.000Z' };
  };
  await store.refresh('foods', date, true);
  const library = store.getSnapshot().data.foods;
  assert.deepEqual(library.map((x) => x.id), [food.id]);
  assert.equal(library[0].barcode, '9300675024235');
  assert.equal(store.getSnapshot().data.foodsRetiredAt, '2026-10-11T03:00:00.000Z');
  // The next refresh asks from the last answer, and a reopened store remembers it.
  await store.refresh('foods', date, true);
  assert.deepEqual(asked, [undefined, { since: '2026-10-11T03:00:00.000Z' }]);
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().data.foodsRetiredAt, '2026-10-11T03:05:00.000Z');
  assert.deepEqual(reopened.getSnapshot().data.foods.map((x) => x.id), [food.id]);
});

test('a server without the retired-foods read still refreshes the library, and keeps no cursor', async () => {
  const f = fixture();
  const store = await ready(f);
  const originalGet = f.connection.get;
  f.connection.get = async (path, query) => {
    if (path.endsWith('/retired')) throw new ApiError(404);
    return originalGet(path, query);
  };
  assert.equal(await store.refresh('foods', date, true), true);
  assert.deepEqual(store.getSnapshot().data.foods.map((x) => x.id), [food.id]);
  assert.equal(store.getSnapshot().data.foodsRetiredAt, null);
  assert.equal(store.getSnapshot().errors.foods, undefined);
});

// #3638. Five counted refusals set a change aside; the changes queued behind it then upload.
async function syncTimes(
  store: NutritionStore,
  times: number,
  f?: { later: (ms?: number) => void },
) {
  for (let n = 0; n < times; n++) {
    f?.later();
    await store.sync();
  }
}
const oats = foodSchema.parse({ ...food, id: id(102), name: 'Oats', calories: 380 });
test('a nutrition change the server refuses for good is set aside, and the next one uploads', async () => {
  const f = fixture();
  f.foods.push(oats);
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  const refusedLog = store.getSnapshot().operations[0];
  f.refused.add(String(refusedLog.payload.id));
  await store.logFoods([{ ...oats, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  f.online(true);
  await syncTimes(store, 3, f);
  assert.equal(store.failed().length, 0, 'held and retried before it is set aside');
  // #4429: both changes go in one push; the server refuses the first alone, so the second lands.
  assert.equal(f.logs.length, 1, 'only the change the server refused waits');
  await syncTimes(store, 2, f);
  assert.deepEqual(
    store.failed().map((item) => [item.list, item.label, item.date, item.attempts]),
    [['nutrition', 'Food log', date, 5]],
  );
  assert.equal(store.failed()[0].error, 'FK ownership check failed');
  assert.deepEqual(
    f.logs.map((log) => log.foodItemId),
    [oats.id],
    'the change behind it uploaded',
  );
  assert.deepEqual(
    store.getSnapshot().operations.map((op) => op.id),
    [refusedLog.id],
  );
  assert.equal(store.getSnapshot().error, null);
  const pushes = f.sent.length;
  await store.sync();
  assert.equal(f.sent.length, pushes, 'a set-aside change is not sent again');
  // Retry from Sync health sends it again; once the server takes it, it leaves the queue.
  f.refused.clear();
  await store.retryRejected(refusedLog.id);
  assert.equal(store.retryState(refusedLog.id), 'synced');
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(f.logs.length, 2);
});

test('a nutrition change whose read-back never shows it is counted and set aside', async () => {
  const f = fixture();
  f.foods.push(oats);
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  const unseen = store.getSnapshot().operations[0];
  f.hidden.add(String(unseen.payload.id));
  await store.logFoods([{ ...oats, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  f.online(true);
  await syncTimes(store, 5, f);
  assert.deepEqual(
    store.failed().map((item) => [item.error, item.attempts]),
    [['Readback not confirmed.', 5]],
  );
  assert.equal(
    f.sent.filter((op) => op.id === unseen.id).length,
    1,
    'pushed once, then read back five times',
  );
  assert.deepEqual(
    store.getSnapshot().operations.map((op) => op.id),
    [unseen.id],
  );
  assert.equal(f.logs.filter((log) => !f.hidden.has(log.id)).length, 1, 'the next log uploaded');
  // Discard drops it from this phone's queue without a request.
  const pushes = f.sent.length;
  await store.discardRejected(unseen.id);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(f.sent.length, pushes);
});

test('one unreadable queued nutrition change is set aside; the rest upload and new logs save (#4720)', async () => {
  const f = fixture();
  f.foods.push(oats);
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.logFoods([{ ...oats, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 2);
  const [first, second] = store.getSnapshot().operations;
  store.cancel();
  // The phone's saved core record now holds a change the current schema no longer accepts.
  const coreKey = [...f.disk.keys()].find((key) => key.includes('nutrition-records.v3'))!;
  const core = JSON.parse(f.disk.get(coreKey)!);
  core.operations[1] = { ...core.operations[1], payload: { ...core.operations[1].payload, quantityMultiplier: 'many' } };
  f.disk.set(coreKey, JSON.stringify(core));
  f.online(true);
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().ready, true);
  assert.deepEqual(reopened.getSnapshot().operations.map((op) => op.id), [first.id]);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0);
  assert.deepEqual(f.logs.map((log) => log.foodItemId), [food.id]);
  // New writes are accepted.
  await reopened.logFoods([{ ...oats, quantityMultiplier: 1 }], date, mealType.id);
  await reopened.sync();
  assert.equal(f.logs.length, 2);
  // The unreadable one is kept as stored, listed for Discard only, and survives a restart.
  const listed = reopened.failed().filter((item) => item.unreadable);
  assert.deepEqual(listed.map((item) => item.id), [second.id]);
  const again = f.make();
  await again.initialize();
  assert.deepEqual(again.failed().filter((item) => item.unreadable).map((item) => item.id), [second.id]);
  await again.discardRejected(second.id, true);
  const last = f.make();
  await last.initialize();
  assert.equal(last.failed().length, 0);
});

test('a refused nutrition change waits out its back-off and the rest of the queue goes ahead (#4720)', async () => {
  const f = fixture();
  f.foods.push(oats);
  const store = await ready(f);
  f.online(false);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  const refusedLog = store.getSnapshot().operations[0];
  f.refused.add(String(refusedLog.payload.id));
  await store.logFoods([{ ...oats, quantityMultiplier: 1 }], date, mealType.id);
  f.online(true);
  await store.sync();
  // The other log went up; the refused one is counted once.
  assert.deepEqual(f.logs.map((log) => log.foodItemId), [oats.id]);
  assert.equal(store.getSnapshot().operations[0].rejected?.attempts, 1);
  const sent = f.sent.length;
  await store.sync();
  assert.equal(f.sent.length, sent, 'inside the back-off nothing is sent');
  f.later(60 * 60_000);
  await store.sync();
  assert.ok(f.sent.length > sent, 'past it, the change is tried again');
  assert.equal(store.getSnapshot().operations[0].rejected?.attempts, 2);
});

test('a failed read of the day is never counted against the change', async () => {
  const f = fixture();
  const store = await ready(f);
  f.failRead(true);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await syncTimes(store, 8, f);
  assert.equal(store.failed().length, 0);
  assert.equal(store.getSnapshot().operations[0].rejected, undefined);
  f.failRead(false);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0);
});

// #4339 (was #3654). A backdated dose's readback asks one owner-scoped route for that supplement's logs
// on that day. It never downloads the sync delta, finds its row among other rows and duplicates, and
// confirms a delete from the tombstone.
function doseReadbackFixture(rows: Record<string, unknown>[]) {
  const f = fixture();
  f.supplements.push(
    supplementSchema.parse({
      id: id(140),
      name: 'Creatine',
      dose: null,
      defaultAmount: 5,
      unit: 'g',
      active: true,
      sortOrder: 0,
      reminderEnabled: false,
      reminderTime: null,
      loggedToday: false,
    }),
  );
  const asked: { path: string; query?: Record<string, string> }[] = [];
  const get = f.connection.get;
  f.connection.get = async (path: string, query?: Record<string, string>) => {
    asked.push({ path, query });
    if (path === `/api/supplements/${id(140)}/log/range`) {
      return { logs: rows };
    }
    return get(path, query);
  };
  return { f, asked };
}
const readbackDay = '2026-10-10';
const ourRow = (extra: Record<string, unknown> = {}) => ({
  supplementId: id(140),
  logDate: readbackDay,
  source: 'manual',
  amount: 5,
  unit: 'g',
  doseText: null,
  deletedAt: null,
  ...extra,
});

test('a backdated dose is confirmed by one read of that supplement and day, never the sync delta (#4339)', async () => {
  const other = ourRow({ supplementId: id(141), amount: 1 });
  const { f, asked } = doseReadbackFixture([other, ourRow(), ourRow()]);
  const store = await ready(f);
  await store.refresh('supplements', date);
  await store.logSupplement(store.view(date).supplements[0], readbackDay);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0, store.getSnapshot().error ?? '');
  assert.equal(asked.filter((x) => x.path.endsWith('/api/sync/pull')).length, 0);
  const reads = asked.filter((x) => x.path.endsWith('/log/range'));
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].query, { from: readbackDay, to: readbackDay });
});

test('a backdated dose whose row reads back with another amount is not confirmed (#4339)', async () => {
  const { f, asked } = doseReadbackFixture([ourRow({ amount: 9 })]);
  const store = await ready(f);
  await store.refresh('supplements', date);
  await store.logSupplement(store.view(date).supplements[0], readbackDay);
  await syncTimes(store, 2, f);
  assert.equal(store.getSnapshot().operations.length, 1);
  assert.equal(asked.filter((x) => x.path.endsWith('/api/sync/pull')).length, 0);
});

// #3670 ②. `nutrition_targets.calories` is an integer: a decimal answered 500 and the queue re-sent
// it on every sync. The current app's form sends whole kcal (`parseInt`), and so does Preview now.
function targetsServer(f: ReturnType<typeof fixture>) {
  let targets: Record<string, unknown> = {};
  const puts: Record<string, unknown>[] = [];
  const connection = {
    ...f.connection,
    get: (path: string, query?: Record<string, string>) =>
      path.endsWith('targets') ? Promise.resolve(targets) : f.connection.get(path, query),
    put: async (_path: string, body: unknown) => {
      const b = body as Record<string, unknown>;
      puts.push(b);
      // What Postgres did before the server fix: refuse a decimal for an integer column.
      if (typeof b.calories === 'number' && !Number.isInteger(b.calories)) {
        throw new ApiError(500);
      }
      targets = { ...targets, ...b };
      return targets;
    },
  };
  let seq = 950;
  const make = () => new NutritionStore(f.storage, connection, () => id(seq++));
  return { puts, make, connection };
}

test('a decimal calorie target is queued, sent and read back as whole kcal (#3670)', async () => {
  const f = fixture();
  const server = targetsServer(f);
  const store = server.make();
  await store.initialize();
  await store.queueHttp('targets', date, { calories: 2150.5, proteinG: 150.5 });
  assert.equal(store.getSnapshot().http[0].payload.calories, 2150);
  await store.sync();
  assert.deepEqual(server.puts, [{ calories: 2150, proteinG: 150.5 }]);
  assert.equal(store.getSnapshot().http.length, 0);
  assert.equal(store.view(date).targets.calories, 2150);
});

test('a decimal calorie target queued by an earlier build loads, uploads and does not hold the queue (#3670)', async () => {
  const f = fixture();
  const server = targetsServer(f);
  const first = server.make();
  await first.initialize();
  await first.queueHttp('targets', date, { calories: 2150 });
  await first.queueHttp('complete', date, { date, complete: true });
  // Rewrite the saved queue as an earlier build left it: the decimal as typed.
  for (const [key, value] of f.disk) {
    if (!value.includes('"kind":"targets"')) continue;
    f.disk.set(key, value.replace('"calories":2150', '"calories":2150.5'));
  }
  const store = server.make();
  await store.initialize();
  assert.equal(store.getSnapshot().http[0].payload.calories, 2150.5);
  await store.sync();
  assert.deepEqual(server.puts.at(-1), { calories: 2150 });
  assert.equal(store.getSnapshot().http.length, 0);
  assert.equal(store.view(date).targets.calories, 2150);
});

// #4317. A target could be set but never cleared: the editor dropped blank fields, the route turned
// an explicit null into "leave it", and the read-back skipped the key, so the save looked fine.
test('a blank targets field is sent as null and a field the draft lacks is left out (#4317)', async () => {
  const { targetsPayload } = await import('../src/features/nutrition/data/targets-payload.ts');
  assert.deepEqual(targetsPayload({ calories: '2100', proteinG: ' ', carbsG: '240' }), {
    calories: 2100,
    proteinG: null,
    carbsG: 240,
  });
});

test('clearing one target clears it on the server and leaves the others (#4317)', async () => {
  const f = fixture();
  let targets: Record<string, unknown> = { calories: 2100, proteinG: 150, carbsG: 240 };
  const puts: Record<string, unknown>[] = [];
  const connection = {
    ...f.connection,
    get: (path: string, query?: Record<string, string>) =>
      path.endsWith('targets') ? Promise.resolve(targets) : f.connection.get(path, query),
    put: async (_path: string, body: unknown) => {
      const b = body as Record<string, unknown>;
      puts.push(b);
      // The fixed server: null clears the column, an absent key is left alone.
      targets = { ...targets, ...b };
      return targets;
    },
  };
  const store = new NutritionStore(f.storage, connection, () => id(990));
  await store.initialize();
  await store.queueHttp('targets', date, { proteinG: null });
  assert.equal(store.view(date).targets.proteinG, null);
  await store.sync();
  assert.deepEqual(puts, [{ proteinG: null }]);
  assert.equal(store.getSnapshot().http.length, 0);
  assert.equal(store.view(date).targets.proteinG, null);
  assert.equal(store.view(date).targets.carbsG, 240);
});

test('a server that ignores a cleared target fails the read-back (#4317)', async () => {
  const f = fixture();
  const targets: Record<string, unknown> = { proteinG: 150 };
  const connection = {
    ...f.connection,
    get: (path: string, query?: Record<string, string>) =>
      path.endsWith('targets') ? Promise.resolve(targets) : f.connection.get(path, query),
    put: async () => targets,
  };
  const store = new NutritionStore(f.storage, connection, () => id(991));
  await store.initialize();
  await store.queueHttp('targets', date, { proteinG: null });
  await store.sync();
  assert.equal(store.getSnapshot().http.length, 1);
});

// #4319. `qtyFromInput` rounded to 0.01 servings, so a tiny amount became 0 (the write then refused)
// and a large serving was distorted: 14 g of a 1,000 g serving became 10 g.
test('qtyFromInput returns no quantity for an amount below the minimum (#4319)', async () => {
  const { qtyFromInput } = await import('../src/features/nutrition/data/quantities.ts');
  assert.equal(qtyFromInput('0.4', 'g', 100), null);
  assert.equal(qtyFromInput('0.004', 'serving', 100), null);
  assert.equal(qtyFromInput('1', 'g', 100), 0.01);
});

test('qtyFromInput keeps a small amount of a large serving exact (#4319)', async () => {
  const { qtyFromInput } = await import('../src/features/nutrition/data/quantities.ts');
  const q = qtyFromInput('14', 'g', 1000);
  assert.equal(q, 0.014);
  assert.equal(Math.round(1000 * q!), 14);
  assert.equal(qtyFromInput('250', 'serving', 1), 100);
});

test('a recipe leaves out an ingredient too small to store instead of a zero quantity (#4319)', () => {
  const salt = {
    name: 'Salt', weightG: 0.05, caloriesPer100g: 0, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 0,
  };
  const items = ingredientItems([salt, { ...salt, name: 'Oats', weightG: 40 }], 1, () => id(201));
  assert.equal(items.length, 1);
  assert.ok(items.every((i) => i.quantityMultiplier >= 0.01));
});

// #4336. Typing "0.5" into Servings: the "0" and "0." used to be refused and the box snapped back.
test('typing 0, 0., 0.5 into servings leaves the box reading 0.5 and the quantity 0.5 (#4336)', async () => {
  const { applyTypedQuantity } = await import('../src/features/nutrition/data/quantities.ts');
  let state = { text: '1', quantity: 1 };
  for (const raw of ['0', '0.', '0.5']) {
    state = applyTypedQuantity(raw, 'serving', 100, state.quantity);
    assert.equal(state.text, raw);
  }
  assert.deepEqual(state, { text: '0.5', quantity: 0.5 });
  assert.equal(applyTypedQuantity('1,5', 'serving', 100, 1).quantity, 1.5);
  assert.equal(applyTypedQuantity('', 'serving', 100, 2).quantity, 2);
});

// Fix round on #4336: the typed text must not outlive a unit switch or a chip press.
test('a unit switch shows the converted amount, not the text typed in the other unit (#4336)', async () => {
  const { quantityBoxText } = await import('../src/features/nutrition/data/quantities.ts');
  const typed = { text: '2', quantity: 2, unit: 'serving' as const };
  assert.equal(quantityBoxText(typed, 2, 'serving', '2'), '2');
  // Servings -> Grams on a 100 g serving: same quantity 2, the box must read 200.
  assert.equal(quantityBoxText(typed, 2, 'g', '200'), '200');
  assert.equal(quantityBoxText(null, 2, 'g', '200'), '200');
});

test('a chip press remounts the quantity box so it shows the chip value (#4336)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(
    new URL('../src/features/nutrition/components/FoodLogger.tsx', import.meta.url),
    'utf8',
  );
  assert.match(src, /<QuantityStepper\s+key=\{`\$\{unit\}:\$\{chipEpoch\}`\}/);
  assert.match(src, /setChipEpoch\(\(n\) => n \+ 1\);\s+update\(\{ quantity: String\(q\) \}\)/);
});

test('the 7-day caption average follows the chosen metric and skips unlogged days', () => {
  const week = [
    { date: '2026-10-10', calories: 1800, proteinG: 120, carbsG: 200, fatG: 61, logged: true },
    { date: '2026-10-11', calories: 900, proteinG: 51, carbsG: 100, fatG: 30, logged: true },
    { date: '2026-10-12', calories: 0, proteinG: 0, carbsG: 0, fatG: 0, logged: false },
  ];
  assert.deepEqual(loggedAverage(week), { days: 2, average: 1350 });
  assert.deepEqual(loggedAverage(week, 'proteinG'), { days: 2, average: 86 });
  assert.deepEqual(loggedAverage(week, 'carbsG'), { days: 2, average: 150 });
  assert.deepEqual(loggedAverage(week, 'fatG'), { days: 2, average: 46 });
});

// #4726: a request that names a queued change's record waits for that change.
test('a plan link waits for the saved meal it names: none sent while it is refused, one once accepted', async () => {
  const f = fixture();
  const patches: unknown[] = [];
  (f.connection as { patch?: unknown }).patch = async (_path: string, body: unknown) => {
    patches.push(body);
    return {};
  };
  // The server keeps the saved meal it accepts, so the read-back shows it.
  let kept: ReturnType<typeof mealSchema.parse>[] = [];
  const originalGet = f.connection.get;
  const originalPost = f.connection.post;
  f.connection.get = async (path) =>
    path.endsWith('saved-meals')
      ? kept
      : path.endsWith('/api/nutrition/meal-plans')
        ? { plans: [{ variants: [{ meals: [{ id: id(900), savedMealId: kept[0]?.id ?? null }] }] }] }
        : originalGet(path);
  f.connection.post = async (path, body) => {
    const op = (body as { mutations: { payload: Record<string, unknown>; domain: string }[] })
      .mutations[0];
    if (op.domain === 'saved_meals' && !f.refused.has(String(op.payload.id))) {
      const p = op.payload as { id: string; name: string; servings: number; items: { foodItemId: string; quantityMultiplier: number }[] };
      const items = p.items.map((i) => ({ ...i, foodItem: f.foods.find((x) => x.id === i.foodItemId)! }));
      kept = [mealSchema.parse({ ...p, items, totals: recipeTotals(p.items, f.foods) })];
    }
    return originalPost(path, body);
  };
  const store = await ready(f);
  f.online(false);
  const [mealId] = await store.saveMeals(
    [{ payload: { name: 'Rice meal', servings: 1, items: [{ foodItemId: food.id, quantityMultiplier: 1 }] }, foods: [] }],
    date,
  );
  await store.queueHttp('plan-link', date, { planMealId: id(900), savedMealId: mealId });
  f.refused.add(String(mealId));
  f.online(true);
  await syncTimes(store, 6, f);
  assert.equal(patches.length, 0, 'the link is not sent while its saved meal is refused');
  assert.equal(store.getSnapshot().http.length, 1, 'the link stays queued');
  f.refused.delete(String(mealId));
  const meal = store.getSnapshot().operations.find((op) => op.domain === 'saved_meals');
  assert.ok(meal);
  await store.retryRejected(meal.id);
  await syncTimes(store, 2, f);
  assert.equal(patches.length, 1, 'the link follows once the meal is accepted');
});

test('discarding a set-aside saved meal drops the plan link that names it, so it is not re-sent for ever (#4726)', async () => {
  const f = fixture();
  const patches: unknown[] = [];
  (f.connection as { patch?: unknown }).patch = async (_path: string, body: unknown) => {
    patches.push(body);
    return {};
  };
  // The server keeps the saved meal it accepts, so the read-back shows it.
  let kept: ReturnType<typeof mealSchema.parse>[] = [];
  const originalGet = f.connection.get;
  const originalPost = f.connection.post;
  f.connection.get = async (path) =>
    path.endsWith('saved-meals')
      ? kept
      : path.endsWith('/api/nutrition/meal-plans')
        ? { plans: [{ variants: [{ meals: [{ id: id(900), savedMealId: kept[0]?.id ?? null }] }] }] }
        : originalGet(path);
  f.connection.post = async (path, body) => {
    const op = (body as { mutations: { payload: Record<string, unknown>; domain: string }[] })
      .mutations[0];
    if (op.domain === 'saved_meals' && !f.refused.has(String(op.payload.id))) {
      const p = op.payload as { id: string; name: string; servings: number; items: { foodItemId: string; quantityMultiplier: number }[] };
      const items = p.items.map((i) => ({ ...i, foodItem: f.foods.find((x) => x.id === i.foodItemId)! }));
      kept = [mealSchema.parse({ ...p, items, totals: recipeTotals(p.items, f.foods) })];
    }
    return originalPost(path, body);
  };
  const store = await ready(f);
  f.online(false);
  const [mealId] = await store.saveMeals(
    [{ payload: { name: 'Rice meal', servings: 1, items: [{ foodItemId: food.id, quantityMultiplier: 1 }] }, foods: [] }],
    date,
  );
  await store.queueHttp('plan-link', date, { planMealId: id(900), savedMealId: mealId });
  f.refused.add(String(mealId));
  f.online(true);
  await syncTimes(store, 6, f);
  assert.equal(patches.length, 0, 'the link is not sent while its saved meal is refused');
  assert.equal(store.getSnapshot().http.length, 1, 'the link stays queued');
  const meal = store.getSnapshot().operations.find((op) => op.domain === 'saved_meals');
  assert.ok(meal);
  await store.discardRejected(meal.id);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.getSnapshot().http.length, 0, 'the orphaned link goes with its meal');
  await syncTimes(store, 2, f);
  assert.equal(patches.length, 0, 'nothing is ever sent for it');
});

// #4726: a log edit the server refused is set aside; a newer change to the same log must win.
async function setAsideEdit(f: ReturnType<typeof fixture>, multiplier: number) {
  const store = await ready(f);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  assert.equal(f.logs.length, 1);
  const log = store.view(date).logs[0];
  f.online(false);
  await store.editLog(log, multiplier);
  await store.sync();
  const older = store.getSnapshot().operations[0];
  f.refused.add(log.id);
  f.online(true);
  await syncTimes(store, 5, f);
  assert.deepEqual(store.failed().map((item) => item.id), [older.id], 'the edit is set aside');
  f.refused.clear();
  return { store, log, older };
}
test('a newer edit accepted drops the older set-aside edit, so Retry cannot undo it (#4726)', async () => {
  const f = fixture();
  const { store, log, older } = await setAsideEdit(f, 2);
  await store.editLog(log, 3);
  await syncTimes(store, 1, f);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(), /older food was replaced by a newer entry/);
  const pushes = f.sent.length;
  await store.retryRejected(older.id);
  assert.equal(f.sent.length, pushes, 'nothing older is sent');
  assert.equal(f.logs[0].quantityMultiplier, 3);
  // The notice is kept until seen, then goes.
  await store.acknowledgeSetAside();
  assert.deepEqual(store.getSnapshot().setAside, []);
});
test('a newer delete accepted keeps the log deleted after Retry on an older set-aside edit (#4726)', async () => {
  const f = fixture();
  const { store, log, older } = await setAsideEdit(f, 2);
  await store.removeLogs([log]);
  await syncTimes(store, 1, f);
  assert.equal(f.logs.length, 0);
  await store.retryRejected(older.id);
  await syncTimes(store, 1, f);
  assert.equal(f.logs.length, 0, 'the log stays deleted');
  assert.equal(store.getSnapshot().operations.length, 0);
});
test('Retry on a set-aside edit is dropped while a newer change is queued or in flight (#4726)', async () => {
  const f = fixture();
  const { store, log, older } = await setAsideEdit(f, 2);
  // In flight: the newer edit is pushed, its read-back fails, so it stays queued and acknowledged.
  f.failRead(true);
  await store.editLog(log, 3);
  await syncTimes(store, 1, f);
  assert.equal(store.getSnapshot().operations.some((op) => op.acknowledged), true);
  const pushes = f.sent.length;
  await store.retryRejected(older.id);
  assert.equal(store.getSnapshot().operations.some((op) => op.id === older.id), false);
  assert.match(store.getSnapshot().setAside.join(), /replaced by a newer entry/);
  f.failRead(false);
  await syncTimes(store, 1, f);
  assert.equal(f.sent.filter((op) => op.id === older.id).length, 5 /* the five refusals */);
  assert.equal(f.logs[0].quantityMultiplier, 3);
  assert.ok(f.sent.length >= pushes);
});
test('discarding an unreadable nutrition record leaves a set-aside good change that shares its id (#4726)', async () => {
  const f = fixture();
  const { store, older } = await setAsideEdit(f, 2);
  store.cancel();
  const coreKey = [...f.disk.keys()].find((key) => key.includes('nutrition-records.v3'))!;
  const core = JSON.parse(f.disk.get(coreKey)!);
  core.operations.push({ ...core.operations[0], payload: { ...core.operations[0].payload, quantityMultiplier: 'many' } });
  f.disk.set(coreKey, JSON.stringify(core));
  const reopened = f.make();
  await reopened.initialize();
  const raw = reopened.failed().find((item) => item.unreadable)!;
  assert.equal(raw.id, older.id, 'the two share an id');
  await reopened.discardRejected(raw.id, true);
  assert.equal(reopened.getSnapshot().unreadable.length, 0);
  assert.deepEqual(reopened.getSnapshot().operations.map((op) => op.id), [older.id]);
});

// #4726 round 4: rows are matched by an explicit key per domain, never by `payload.id` alone.
const creatineSupplement = (n: number, name: string) =>
  supplementSchema.parse({
    id: id(n),
    name,
    dose: null,
    defaultAmount: 5,
    unit: 'g',
    active: true,
    sortOrder: n,
    reminderEnabled: false,
    reminderTime: null,
    loggedToday: false,
  });
test('a set-aside dose of one supplement is kept when another supplement is accepted (#4726)', async () => {
  const f = fixture();
  f.supplements.push(creatineSupplement(130, 'Creatine'), creatineSupplement(131, 'Zinc'));
  const store = await ready(f);
  await store.refresh('supplements', date);
  const [creatine, zinc] = store.view(date).supplements;
  f.online(false);
  await store.logSupplement(creatine, date);
  f.refused.add(`supplement_logs:${creatine.id}:${date}`);
  f.online(true);
  await syncTimes(store, 8, f);
  assert.equal(store.failed().length, 1, 'the Creatine dose is set aside');
  await store.logSupplement(zinc, date);
  await syncTimes(store, 2, f);
  assert.equal(store.failed().length, 1, 'Creatine stays set aside, with Retry and Discard');
  assert.doesNotMatch(store.getSnapshot().setAside.join(), /replaced/);
});
test('the same supplement taken again drops the older set-aside dose, naming a supplement (#4726)', async () => {
  const f = fixture();
  f.supplements.push(creatineSupplement(130, 'Creatine'));
  const store = await ready(f);
  await store.refresh('supplements', date);
  const [creatine] = store.view(date).supplements;
  f.online(false);
  await store.logSupplement(creatine, date);
  f.refused.add(`supplement_logs:${creatine.id}:${date}`);
  f.online(true);
  await syncTimes(store, 8, f);
  assert.equal(store.failed().length, 1);
  f.refused.clear();
  const [again] = store.view(date).supplements;
  await store.logSupplement({ ...again, loggedToday: false }, date, 6);
  await syncTimes(store, 2, f);
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(), /older supplement was replaced/);
});
test('a set-aside check-in for one day is kept when another day is accepted (#4726)', async () => {
  const f = fixture();
  const store = await ready(f);
  const other = '2026-03-14';
  f.online(false);
  await store.enqueue([{ domain: 'day_checkins', date, payload: { phase: 'evening', soreMuscles: [], journal: 'a' } }]);
  f.refused.add(`day_checkins:${date}`);
  f.online(true);
  await syncTimes(store, 8, f);
  assert.equal(store.failed().length, 1, 'the check-in is set aside');
  await store.enqueue([{ domain: 'day_checkins', date: other, payload: { phase: 'evening', soreMuscles: [], journal: 'b' } }]);
  await syncTimes(store, 2, f);
  assert.equal(store.failed().length, 1, 'the other day does not drop it');
  assert.doesNotMatch(store.getSnapshot().setAside.join(), /replaced/);
});
test('an operation missing its key fields matches nothing and is never dropped (#4726)', () => {
  const op = (n: number, payload: Record<string, unknown>) =>
    ({ id: id(n), domain: 'supplement_logs', date, payload, acknowledged: false }) as never;
  assert.equal(rowKeyOf(op(1, {})), `op:${id(1)}`);
  assert.notEqual(rowKeyOf(op(1, {})), rowKeyOf(op(2, {})));
  assert.notEqual(rowKeyOf(op(1, { supplementId: id(5) })), rowKeyOf(op(2, { supplementId: id(6) })));
  assert.equal(rowKeyOf(op(1, { supplementId: id(5) })), rowKeyOf(op(2, { supplementId: id(5) })));
});
test('every outbox domain has a row-key entry (#4726)', () => {
  const domains = domainSchema.options;
  assert.ok(domains.length >= 7);
  assert.deepEqual(Object.keys(ROW_KEYS).sort(), [...domains].sort());
});

// #4726 round 5: http requests carry row keys (complete: kind + date, targets and restrictions:
// kind, plan-link: planMealId), and a newer accepted request drops an older set-aside one.
test('complete false set aside, then true accepted: Retry leaves the day complete (#4726)', async () => {
  const f = fixture();
  const store = await ready(f);
  let refuseFalse = true;
  const originalPost = f.connection.post;
  f.connection.post = async (path, body) => {
    if (
      refuseFalse &&
      path.endsWith('food-logging-complete') &&
      (body as { complete: boolean }).complete === false
    ) {
      throw new ApiError(422, undefined, undefined, path, true);
    }
    return originalPost(path, body);
  };
  await store.queueHttp('complete', date, { date, complete: false });
  await syncTimes(store, 6, f);
  const older = store.getSnapshot().http[0];
  assert.deepEqual(store.failed().map((item) => item.id), [older.id], 'the request is set aside');
  refuseFalse = false;
  await store.queueHttp('complete', date, { date, complete: true });
  await syncTimes(store, 2, f);
  assert.equal(f.completions.has(date), true);
  assert.equal(store.getSnapshot().http.length, 0, 'the older request went with the newer one');
  assert.match(store.getSnapshot().setAside.join(), /older food logging complete was replaced/);
  await store.retryRejected(older.id);
  await syncTimes(store, 2, f);
  assert.equal(f.completions.has(date), true, 'the day stays complete');
});
test('Retry of a set-aside complete request is dropped while a newer one is queued (#4726)', async () => {
  const f = fixture();
  const store = await ready(f);
  let refuseFalse = true;
  const originalPost = f.connection.post;
  const posted: boolean[] = [];
  f.connection.post = async (path, body) => {
    if (path.endsWith('food-logging-complete')) {
      posted.push((body as { complete: boolean }).complete);
      if (refuseFalse && (body as { complete: boolean }).complete === false) {
        throw new ApiError(422, undefined, undefined, path, true);
      }
    }
    return originalPost(path, body);
  };
  await store.queueHttp('complete', date, { date, complete: false });
  await syncTimes(store, 6, f);
  const older = store.getSnapshot().http[0];
  refuseFalse = false;
  f.online(false);
  await store.queueHttp('complete', date, { date, complete: true });
  await store.retryRejected(older.id);
  assert.deepEqual(store.getSnapshot().http.map((op) => op.id === older.id), [false]);
  assert.match(store.getSnapshot().setAside.join(), /older food logging complete was replaced/);
  f.online(true);
  await syncTimes(store, 2, f);
  assert.equal(f.completions.has(date), true);
  assert.equal(posted.filter((value) => value === false).length, 5, 'only the five refusals');
});
test('targets: a newer accepted request drops the older set-aside one (#4726)', async () => {
  const f = fixture();
  const server = targetsServer(f);
  let clock = Date.parse(date + 'T03:00:00Z');
  let seq = 970;
  const store = new NutritionStore(f.storage, server.connection, () => id(seq++), () => {}, () => clock);
  await store.initialize();
  const original = server.connection;
  let refuse = true;
  const put = original.put;
  original.put = async (path, body) => {
    if (refuse) {
      throw new ApiError(422, undefined, undefined, path, true);
    }
    return put(path, body);
  };
  await store.queueHttp('targets', date, { proteinG: 80 });
  await syncTimes(store, 6, { later: () => void (clock += 40 * 60_000) });
  const older = store.getSnapshot().http[0];
  assert.deepEqual(store.failed().map((item) => item.id), [older.id]);
  refuse = false;
  await store.queueHttp('targets', date, { proteinG: 120 });
  await syncTimes(store, 2, { later: () => void (clock += 40 * 60_000) });
  assert.equal(store.getSnapshot().http.length, 0);
  assert.match(store.getSnapshot().setAside.join(), /older target was replaced/);
  const sentBefore = server.puts.length;
  await store.retryRejected(older.id);
  await syncTimes(store, 1, { later: () => void (clock += 40 * 60_000) });
  assert.equal(server.puts.length, sentBefore, 'the older targets are never re-sent');
  assert.equal(server.puts.at(-1)?.proteinG, 120);
});

// #4736: the phone keys a planned-meal answer on its change's date, the server on `logDate ?? date`.
// They come from one date today; queueing one that disagrees is refused, not keyed two ways.
test('a planned meal answer is queued only when its payload date matches its change date (#4736)', async () => {
  const f = fixture();
  const store = await ready(f);
  const planMealId = id(40);
  await assert.rejects(
    store.enqueue([
      { domain: 'plan_meal_answers', date, payload: { planMealId, logDate: '2026-10-12', deleted: true } },
    ]),
    /same day/,
  );
  assert.equal(store.getSnapshot().operations.length, 0, 'nothing was queued');
  // The same date, in either separator, and an answer with no logDate (the server uses the change's date).
  assert.doesNotThrow(() =>
    assertSameAnswerDate({ domain: 'plan_meal_answers', date, payload: { planMealId, logDate: '2026/10/11' } }),
  );
  assert.doesNotThrow(() => assertSameAnswerDate({ domain: 'plan_meal_answers', date, payload: { planMealId } }));
  assert.throws(() =>
    assertSameAnswerDate({ domain: 'plan_meal_answers', date, payload: { planMealId, logDate: 5 } }),
  );
  // Other domains are not asked.
  assert.doesNotThrow(() => assertSameAnswerDate({ domain: 'food_logs', date, payload: { logDate: 'x' } }));
  await store.enqueue([{ domain: 'plan_meal_answers', date, payload: { planMealId, logDate: date, deleted: true } }]);
  assert.equal(store.getSnapshot().operations.length, 1);
});

// #4312: the server skips a saved-meal create or edit for a meal deleted since, and says so. The
// change is settled: it leaves the queue and the list overlay, and is not retried or dead-lettered.
test('a saved-meal edit the server skipped for a deleted meal leaves the list and the queue (#4312)', async () => {
  const f = fixture();
  const originalPost = f.connection.post;
  f.connection.get = ((get) => async (path: string, query?: Record<string, string>) =>
    path.endsWith('saved-meals') ? [] : get(path, query))(f.connection.get);
  f.connection.post = async (path, body) => {
    const op = (body as { mutations: { id: string; date: string; domain: string }[] }).mutations[0];
    if (op.domain === 'saved_meals') {
      return {
        processed: 1,
        errors: [],
        warnings: [{ id: op.id, domain: op.domain, date: op.date, warning: SAVED_MEAL_DELETED_WARNING }],
      };
    }
    return originalPost(path, body);
  };
  const store = await ready(f);
  await store.saveMeals(
    [{ payload: { name: 'Rice meal', servings: 1, items: [{ foodItemId: food.id, quantityMultiplier: 1 }] }, foods: [] }],
    date,
  );
  assert.equal(store.view(date).meals.length, 1, 'shown while queued');
  await syncTimes(store, 4, f);
  const snapshot = store.getSnapshot();
  assert.equal(snapshot.operations.length, 0, 'nothing left queued or dead-lettered');
  assert.equal(store.view(date).meals.length, 0, 'the deleted meal is not back in the library');
});

// #5255: another phone or the web deleted a food this phone then changed. The server writes nothing
// and says so; the change is settled, the food leaves the day and its total, and the person is told once.
const FOOD_GONE_NOTICE = 'A food you changed had been deleted, so the change was not saved.';
function deletedElsewhere(f: ReturnType<typeof fixture>) {
  const gone = new Set<string>();
  const post = f.connection.post;
  let says = true;
  let refuseBatches = false;
  f.connection.post = async (path: string, body: unknown) => {
    if (!path.endsWith('sync/push')) return post(path, body);
    const mutations = (body as { mutations: typeof f.sent }).mutations;
    if (refuseBatches && mutations.length > 1) {
      const refusal = new ApiError(400);
      refusal.validation = true;
      throw refusal;
    }
    const skipped = mutations.filter(
      (op) => op.domain === 'food_logs' && !op.payload.deleted && gone.has(String(op.payload.id)),
    );
    const answer = (await post(path, {
      mutations: mutations.filter((op) => !skipped.includes(op)),
    })) as { processed: number; errors: unknown[] };
    return {
      ...answer,
      processed: answer.processed + skipped.length,
      ...(says && skipped.length
        ? { warnings: skipped.map((op) => ({ id: op.id, warning: 'skipped: the food log was deleted' })) }
        : {}),
    } as never;
  };
  return {
    delete: (logId: string) => {
      gone.add(logId);
      const at = f.logs.findIndex((log) => log.id === logId);
      if (at >= 0) f.logs.splice(at, 1);
    },
    // A server from before #5255 skips nothing and says nothing; the log is still not listed.
    quiet: (value: boolean) => {
      says = !value;
    },
    refuseBatches: () => {
      refuseBatches = true;
    },
  };
}
async function onTwoPhones(count = 1) {
  const f = fixture();
  f.foods.push(oats);
  const server = deletedElsewhere(f);
  const store = await ready(f);
  await store.logFoods(
    [food, oats].slice(0, count).map((item) => ({ ...item, quantityMultiplier: 1 })),
    date,
    mealType.id,
  );
  await store.sync();
  return { f, server, store, logs: store.view(date).logs };
}
function assertDropped(store: NutritionStore, logId: string, notices = [FOOD_GONE_NOTICE]) {
  assert.equal(store.getSnapshot().operations.length, 0, 'nothing left queued');
  assert.equal(store.failed().length, 0, 'nothing in Sync health');
  assert.equal(store.view(date).logs.some((log) => log.id === logId), false, 'gone from the day');
  assert.deepEqual(store.getSnapshot().setAside, notices);
}

test('an edit to a food deleted elsewhere is dropped, leaves the total and is told once (#5255)', async () => {
  const { server, store, logs: [log] } = await onTwoPhones();
  server.delete(log.id);
  await store.editLog(log, 3);
  await syncTimes(store, 1);
  assertDropped(store, log.id);
  assert.equal(store.view(date).totals?.calories, 0);
  await store.acknowledgeSetAside();
  await syncTimes(store, 1);
  assert.deepEqual(store.getSnapshot().setAside, [], 'not told again');
});

test('the change beside it in the same upload is stored (#5255)', async () => {
  const { f, server, store, logs: [first, second] } = await onTwoPhones(2);
  server.delete(first.id);
  f.online(false);
  await store.editLog(first, 3);
  await store.editLog(second, 2);
  await store.sync();
  f.online(true);
  await syncTimes(store, 1, f);
  assertDropped(store, first.id);
  assert.equal(store.view(date).logs.find((log) => log.id === second.id)?.quantityMultiplier, 2);
});

test('two queued edits of a deleted food are both dropped with one notice (#5255)', async () => {
  const { f, server, store, logs: [log] } = await onTwoPhones();
  server.delete(log.id);
  f.online(false);
  await store.editLog(log, 2);
  await store.editLog(log, 3);
  await store.sync();
  f.online(true);
  await syncTimes(store, 2, f);
  assertDropped(store, log.id);
});

test('an edit sent on its own, after a batch was refused, is dropped too (#5255)', async () => {
  const { f, server, store, logs: [first, second] } = await onTwoPhones(2);
  server.delete(first.id);
  server.refuseBatches();
  f.online(false);
  await store.editLog(first, 3);
  await store.editLog(second, 2);
  await store.sync();
  f.online(true);
  await syncTimes(store, 2, f);
  assertDropped(store, first.id);
});

test('this phone deleting the food after its edit is told nothing (#5255)', async () => {
  const { f, server, store, logs: [log] } = await onTwoPhones();
  server.delete(log.id);
  f.online(false);
  await store.editLog(log, 3);
  await store.removeLogs([log]);
  await store.sync();
  f.online(true);
  await syncTimes(store, 2, f);
  assertDropped(store, log.id, []);
});

test('Undo after that delete adds the food again, and it takes an edit (#5255)', async () => {
  const { server, store, logs: [log] } = await onTwoPhones();
  server.delete(log.id);
  await store.editLog(log, 3);
  await syncTimes(store, 1);
  await store.restoreLogs([{ ...log, id: id(900) }]);
  await syncTimes(store, 1);
  await store.editLog(store.view(date).logs[0], 2);
  await syncTimes(store, 1);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.deepEqual(store.view(date).logs.map((row) => [row.id, row.quantityMultiplier]), [[id(900), 2]]);
});

test('an edit whose answer was lost is dropped when it is sent again (#5255)', async () => {
  const { f, server, store, logs: [log] } = await onTwoPhones();
  f.lost();
  await store.editLog(log, 3);
  await store.sync();
  server.delete(log.id);
  await syncTimes(store, 1, f);
  assertDropped(store, log.id);
});

// Also where an edit the server took, but the phone had not read back before the delete, ends up.
test('an edit already set aside in Sync health is dropped by Retry (#5255)', async () => {
  const { f, server, store, logs: [log] } = await onTwoPhones();
  server.delete(log.id);
  server.quiet(true);
  await store.editLog(log, 3);
  await syncTimes(store, 8, f);
  assert.equal(store.failed().length, 1, 'as before the update: stuck in Sync health');
  server.quiet(false);
  await store.retryRejected(store.failed()[0].id);
  assertDropped(store, log.id);
});

// The same for a supplement's own details (#5255).
test('an edit to a supplement deleted elsewhere is dropped and leaves the list (#5255)', async () => {
  const f = fixture();
  const supplement = supplementSchema.parse({
    id: id(160), name: 'Test tablet', sortOrder: 0, active: true, reminderEnabled: false,
    reminderTime: null, loggedToday: false,
  });
  f.supplements.push(supplement);
  const post = f.connection.post;
  f.connection.post = async (path: string, body: unknown) => {
    const [op] = (body as { mutations: typeof f.sent }).mutations ?? [];
    if (op?.domain !== 'supplements') return post(path, body);
    return { processed: 1, errors: [], warnings: [{ id: op.id, warning: 'skipped: the supplement was deleted' }] } as never;
  };
  const store = await ready(f);
  await store.refresh('supplements', date);
  assert.equal(store.view(date).supplements.length, 1);
  f.supplements.length = 0;
  await store.enqueue([{ domain: 'supplements', date, payload: { id: supplement.id, name: 'Renamed tablet' } }]);
  await syncTimes(store, 1);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.view(date).supplements.length, 0);
  assert.deepEqual(store.getSnapshot().setAside, [
    'A supplement you changed had been deleted, so the change was not saved.',
  ]);
});

// #5257: another phone or the web deleted a supplement this phone then ticks. The server stores the
// dose; the list no longer names the supplement, so the accepted tick is settled and nothing is said.
async function tickedDeletedElsewhere() {
  const f = fixture();
  f.supplements.push(
    supplementSchema.parse({
      id: id(150),
      name: 'Test tablet',
      dose: null,
      defaultAmount: 1,
      unit: 'mg',
      active: true,
      sortOrder: 0,
      reminderEnabled: false,
      reminderTime: null,
      loggedToday: false,
    }),
  );
  const store = await ready(f);
  await store.refresh('supplements', date);
  const [tablet] = store.view(date).supplements;
  return { f, store, tablet };
}
function assertSettled(store: NutritionStore) {
  assert.equal(store.getSnapshot().operations.length, 0, 'nothing left queued');
  assert.equal(store.failed().length, 0, 'nothing in Sync health');
  assert.deepEqual(store.getSnapshot().setAside, [], 'nothing was lost, so nothing is said');
  assert.deepEqual(store.view(date).supplements, []);
}

test('a tick of a supplement deleted elsewhere is stored and settled (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  f.supplements.splice(0);
  await store.logSupplement(tablet, date);
  await syncTimes(store, 1);
  assertSettled(store);
  assert.equal(f.sent.filter((op) => op.domain === 'supplement_logs').length, 1);
});

test('a tick and an untick queued for it both settle (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  f.supplements.splice(0);
  f.online(false);
  await store.logSupplement(tablet, date);
  await store.logSupplement(store.view(date).supplements[0], date);
  await store.sync();
  f.online(true);
  await syncTimes(store, 3, f);
  assertSettled(store);
});

test('a tick whose answer was lost settles when it is sent again (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  f.supplements.splice(0);
  f.lost();
  await store.logSupplement(tablet, date);
  await syncTimes(store, 3, f);
  assertSettled(store);
});

test('a tick already in Sync health clears on Retry (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  // Listed but not showing the tick, until the app has given up on it.
  const listed = f.supplements[0];
  const post = f.connection.post;
  f.connection.post = async (path: string, body: unknown) => {
    const answer = await post(path, body);
    listed.loggedToday = false;
    return answer;
  };
  await store.logSupplement(tablet, date);
  await syncTimes(store, 6, f);
  assert.equal(store.failed().length, 1);
  f.supplements.splice(0);
  await store.retryRejected(store.failed()[0].id);
  await syncTimes(store, 1, f);
  assertSettled(store);
});

test('the phone\'s own queued delete still goes after its tick (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  f.supplements.splice(0);
  f.online(false);
  await store.logSupplement(tablet, date);
  await store.enqueue([{ domain: 'supplements', date, payload: { id: tablet.id, deleted: true } }]);
  await store.sync();
  f.online(true);
  await syncTimes(store, 3, f);
  assertSettled(store);
  assert.equal(f.sent.some((op) => op.domain === 'supplements' && op.payload.deleted === true), true);
});

test('a tick answered after an account switch stays queued (#5257)', async () => {
  const { f, store, tablet } = await tickedDeletedElsewhere();
  f.supplements.splice(0);
  const post = f.connection.post;
  f.connection.post = async (path: string, body: unknown) => {
    const answer = await post(path, body);
    store.cancel();
    return answer;
  };
  await store.logSupplement(tablet, date);
  await store.sync();
  const reopened = f.make();
  f.connection.post = async () => {
    throw new Error('offline');
  };
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().operations.length, 1);
});

// #5260. The server took this phone's change, and the same row was changed again before the phone
// read it back. `meanwhile` is what the other phone or the web did in between.
async function changedBeforeReadBack(
  change: (store: NutritionStore, log: ReturnType<NutritionStore['view']>['logs'][number]) => Promise<unknown>,
  meanwhile: (row: ReturnType<typeof scaledLog>) => void,
) {
  const f = fixture();
  const store = await ready(f);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  const log = store.view(date).logs[0];
  const post = f.connection.post;
  let once = true;
  f.connection.post = async (path: string, body: unknown) => {
    const answer = await post(path, body);
    if (once && path.endsWith('sync/push')) {
      once = false;
      meanwhile(f.logs[0]);
    }
    return answer;
  };
  f.online(false);
  await change(store, log);
  await store.sync();
  f.online(true);
  await syncTimes(store, 6, f);
  return { f, store };
}
function assertNewerShown(store: NutritionStore, quantity: number) {
  assert.deepEqual(store.failed(), [], 'nothing in Sync health');
  assert.equal(store.getSnapshot().operations.length, 0, 'nothing left queued');
  assert.equal(store.view(date).logs[0].quantityMultiplier, quantity, 'the newer value is shown');
}

test('an accepted edit that a newer one overtook before the read-back is settled (#5260)', async () => {
  const { store } = await changedBeforeReadBack(
    (store, log) => store.editLog(log, 2),
    (row) => (row.quantityMultiplier = 4),
  );
  assertNewerShown(store, 4);
});
test('an accepted new food changed elsewhere before the read-back is settled (#5260)', async () => {
  const f = fixture();
  const store = await ready(f);
  const post = f.connection.post;
  f.connection.post = async (path: string, body: unknown) => {
    const answer = await post(path, body);
    if (f.logs[0]) f.logs[0].quantityMultiplier = 4;
    return answer;
  };
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await syncTimes(store, 6, f);
  assertNewerShown(store, 4);
});
test('an accepted edit the read-back still shows as before is not settled (#5260)', async () => {
  const { store } = await changedBeforeReadBack(
    (store, log) => store.editLog(log, 2),
    (row) => (row.quantityMultiplier = 1),
  );
  assert.deepEqual(
    store.failed().map((item) => item.error),
    ['Readback not confirmed.'],
  );
});
test('an accepted edit whose read-back failed is not settled (#5260)', async () => {
  const f = fixture();
  const store = await ready(f);
  await store.logFoods([{ ...food, quantityMultiplier: 1 }], date, mealType.id);
  await store.sync();
  f.failRead(true);
  await store.editLog(store.view(date).logs[0], 2);
  await syncTimes(store, 6, f);
  assert.equal(store.getSnapshot().operations.length, 1, 'still waiting for its read-back');
  f.logs[0].quantityMultiplier = 4;
  f.failRead(false);
  await syncTimes(store, 1, f);
  assertNewerShown(store, 4);
});
test('an undone delete changed elsewhere before the read-back is settled (#5260)', async () => {
  const { store } = await changedBeforeReadBack(
    async (store, log) => {
      await store.removeLogs([log]);
      await store.restoreLogs([{ ...log, id: id(900) }]);
    },
    (row) => (row.quantityMultiplier = 4),
  );
  assertNewerShown(store, 4);
});
