// #4429: the day, food list and saved meal reads come without the pictures the phone already holds.
// A picture is never lost to that: what the phone cannot fill from its own copy it reads by id, and a
// read that cannot fill every row saves nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FOOD_PHOTOS_PATH, withPhotoVersion } from '@trainingai/shared/nutrition/food-photo';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import {
  foodSchema,
  mealTypeSchema,
  scaledLog,
  type Food,
  type FoodLog,
  type SavedMeal,
} from '../src/features/nutrition/data/models.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { date, id, mealType as lunch, now } from './nutrition-fixture-4427.ts';

const mealType = mealTypeSchema.parse(lunch);
/** A made-up 12 KB thumbnail; `mark` makes each one different at the same length. */
const picture = (mark: string) => `data:image/jpeg;base64,${mark.repeat(4)}${'QUJD'.repeat(3000)}`;
const food = (n: number, image: string | null) =>
  foodSchema.parse({
    id: id(200 + n),
    name: `Made-up food ${n}`,
    source: 'manual',
    servingSizeG: 100,
    calories: 100,
    proteinG: 1,
    carbsG: 1,
    fatG: 1,
    imageDataUri: image,
  });

/** The server, shared by every phone in a test. `knowsOption` false is production before release. */
function server(knowsOption = true) {
  const foods = new Map<string, Food>(
    ['AAAA', 'BBBB', 'CCCC', 'DDDD'].map((mark, i) => {
      const f = food(i + 1, picture(mark));
      return [f.id, f];
    }),
  );
  const logs: FoodLog[] = [];
  const meals: SavedMeal[] = [];
  const photoReads: string[][] = [];
  let bytes = 0;
  let failPhotos: Error | null = null;
  /** Ids the photo read does not return, as for a food it does not own. */
  const unlisted = new Set<string>();
  let fullReads = 0;
  let gate: Promise<void> | null = null;
  const log = (n: number, foodId: string) =>
    logs.push(
      scaledLog(foods.get(foodId)!, {
        id: id(n),
        date,
        mealTypeId: mealType.id,
        foodItemId: foodId,
        quantityMultiplier: 1,
        loggedAt: `${date}T02:00:00Z`,
        savedMealId: null,
        mealGroupId: null,
        mealGroupName: null,
      }),
    );
  [...foods.keys()].forEach((foodId, i) => log(300 + i, foodId));
  const answer = (value: unknown) => {
    const text = JSON.stringify(value);
    bytes += text.length;
    return JSON.parse(text) as unknown;
  };
  const connection = (userId = 'one') => ({
    origin: 'https://example.com',
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>) => {
      const row = (f: Food) => {
        const current = foods.get(f.id)!;
        return knowsOption && query?.photos === 'versions' ? withPhotoVersion(current) : current;
      };
      if (path.endsWith('food-logs')) {
        if (!query?.photos) fullReads++;
        return answer(logs.map((l) => ({ ...l, foodItem: row(l.foodItem) })));
      }
      if (path.endsWith('/food-items')) return answer([...foods.values()].map(row));
      if (path.endsWith('saved-meals')) {
        return answer(
          meals.map((m) => ({
            ...m,
            items: m.items.map((i) => ({ ...i, foodItem: row(i.foodItem) })),
          })),
        );
      }
      if (path.endsWith('meal-types')) return [mealType];
      if (path.endsWith('meal-statuses')) return { date, statuses: [] };
      return [];
    },
    post: async (path: string, body: unknown) => {
      if (path === FOOD_PHOTOS_PATH) {
        const { ids } = body as { ids: string[] };
        photoReads.push(ids);
        if (gate) await gate;
        if (failPhotos) throw failPhotos;
        return answer({
          photos: ids.filter((i) => !unlisted.has(i)).map((i) => ({ id: i, imageDataUri: foods.get(i)!.imageDataUri ?? null })),
        });
      }
      const batch = (
        body as {
          mutations?: { id: string; domain: string; payload: Record<string, string> }[];
        }
      ).mutations;
      for (const op of batch ?? []) {
        if (op.domain === 'food_logs' && !logs.some((l) => l.id === op.payload.id)) {
          logs.push(
            scaledLog(foods.get(op.payload.foodItemId!)!, op.payload as unknown as FoodLog),
          );
        }
      }
      return { processed: batch?.length ?? 0, errors: [] };
    },
  });
  return {
    foods,
    logs,
    meals,
    log,
    connection,
    photoReads,
    bytes: () => bytes,
    failPhotos: (error: Error | null) => void (failPhotos = error),
    unlisted,
    fullReads: () => fullReads,
    holdPhotos: (promise: Promise<void> | null) => void (gate = promise),
  };
}

function phone(at: ReturnType<typeof server>, disk = new Map<string, string>(), userId = 'one') {
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => void disk.set(key, value),
    remove: async (key: string) => void disk.delete(key),
  };
  let n = 9000;
  const store = new NutritionStore(
    storage,
    at.connection(userId) as never,
    () => id(n++),
    () => {},
    now,
  );
  const read = async () => {
    await store.refresh('mealTypes', date, true);
    for (const kind of ['foods', 'meals', 'logs'] as const) await store.refresh(kind, date, true);
  };
  const start = async () => {
    await store.initialize();
    await read();
  };
  /** What the phone shows for each food on the day. */
  const shown = () =>
    new Map(store.view(date).logs.map((l) => [l.foodItemId, l.foodItem.imageDataUri]));
  return { store, disk, read, start, shown };
}

const all = (at: ReturnType<typeof server>) =>
  new Map([...at.foods.values()].map((f) => [f.id, f.imageDataUri]));

/** The bytes read after one food is logged on a day with four photo foods. */
async function afterOneLog(knowsOption: boolean) {
  const at = server(knowsOption);
  const p = phone(at);
  await p.start();
  const before = at.bytes();
  await p.store.logFoods(
    [{ ...at.foods.get(id(201))!, quantityMultiplier: 2 }],
    date,
    mealType.id,
  );
  await p.store.sync();
  assert.equal(at.logs.length, 5);
  assert.deepEqual(p.shown(), all(at));
  p.store.cancel();
  return at.bytes() - before;
}

test('logging one food reads the day back without the four pictures', async (t) => {
  const old = await afterOneLog(false);
  const short = await afterOneLog(true);
  t.diagnostic(`bytes read after one log: ${old} with the pictures, ${short} without`);
  assert.ok(old > 4 * 12_000, `${old}`);
  assert.ok(short < 4_000, `${short}`);
});

test('a phone holding nothing reads the pictures with the rows, and asks for no more', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  assert.deepEqual(p.shown(), all(at));
  assert.equal(at.photoReads.length, 0);
  p.store.cancel();
});

test('closed and opened again, it fills the short answer from what it saved', async () => {
  const at = server();
  const first = phone(at);
  await first.start();
  first.store.cancel();
  const again = phone(at, first.disk);
  await again.start();
  assert.deepEqual(again.shown(), all(at));
  assert.equal(at.photoReads.length, 0);
  again.store.cancel();
});

test('foods added on another phone are read by id, in one request', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  for (const n of [5, 6]) {
    const f = food(n, picture(n === 5 ? 'EEEE' : 'FFFF'));
    at.foods.set(f.id, f);
    at.log(400 + n, f.id);
  }
  await p.store.refresh('logs', date, true);
  assert.deepEqual(at.photoReads, [[id(205), id(206)]]);
  assert.deepEqual(p.shown(), all(at));
  p.store.cancel();
});

test('a picture changed on the server is read again, and a removed one goes', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  at.foods.set(id(201), food(1, picture('ZZZZ')));
  at.foods.set(id(202), food(2, null));
  await p.read();
  assert.ok(at.photoReads.every((ids) => ids.length === 1 && ids[0] === id(201)));
  assert.deepEqual(p.shown(), all(at));
  assert.equal(p.shown().get(id(202)), null);
  const library = p.store.view(date).foods;
  assert.equal(library.find((f) => f.id === id(202))!.imageDataUri, null);
  p.store.cancel();
});

test('saved meal ingredients keep their pictures through a short read', async () => {
  const at = server();
  at.meals.push({
    id: id(500),
    name: 'Made-up meal',
    servings: 1,
    mealTypeIds: [],
    items: [{ foodItemId: id(201), quantityMultiplier: 1, foodItem: at.foods.get(id(201))! }],
    totals: { calories: 100, proteinG: 1, carbsG: 1, fatG: 1 },
  });
  const p = phone(at);
  await p.start();
  await p.read();
  const [meal] = p.store.view(date).meals;
  assert.equal(meal!.items[0]!.foodItem.imageDataUri, picture('AAAA'));
  assert.ok(!('photoVersion' in meal!.items[0]!.foodItem));
  p.store.cancel();
});

test('a server that does not know the option is used as it is', async () => {
  const at = server(false);
  const p = phone(at);
  await p.start();
  at.foods.set(id(201), food(1, picture('ZZZZ')));
  await p.read();
  assert.equal(at.photoReads.length, 0);
  assert.deepEqual(p.shown(), all(at));
  p.store.cancel();
});

test('offline during the picture read nothing is saved, and the next read puts it right', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  const had = p.shown();
  const f = food(7, picture('GGGG'));
  at.foods.set(f.id, f);
  at.log(407, f.id);
  at.failPhotos(new TypeError('Network request failed'));
  await p.store.refresh('logs', date, true);
  assert.deepEqual(p.shown(), had, 'the day is as it was, with no row lacking its picture');
  assert.ok(p.store.getSnapshot().errors[`logs:${date}`]);
  at.failPhotos(null);
  await p.store.refresh('logs', date, true);
  assert.deepEqual(p.shown(), all(at));
  p.store.cancel();
});

test('signing out during the picture read saves nothing, and another account starts from its own', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  const f = food(8, picture('HHHH'));
  at.foods.set(f.id, f);
  at.log(408, f.id);
  let release = () => {};
  at.holdPhotos(new Promise<void>((resolve) => (release = resolve)));
  const reading = p.store.refresh('logs', date, true);
  for (let i = 0; i < 200 && !at.photoReads.length; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(at.photoReads.length, 1, 'the picture read is in flight');
  const saved = new Map(p.disk);
  p.store.cancel();
  release();
  at.holdPhotos(null);
  await reading;
  assert.deepEqual(p.disk, saved);
  const other = phone(at, new Map(), 'two');
  await other.start();
  assert.deepEqual(other.shown(), all(at));
  assert.equal(at.photoReads.length, 1, 'the new account holds nothing, so it reads the pictures whole');
  other.store.cancel();
});

test('a new food still waiting to upload gives its own picture to the read that names it', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  const offline = at.connection().post;
  // The upload's answer never arrives, so the food stays queued with its picture.
  (p.store as unknown as { connection: { post: typeof offline } }).connection.post = async (
    path,
    body,
  ) => {
    if (path === FOOD_PHOTOS_PATH) return offline(path, body);
    throw new Error('No connection.');
  };
  const { id: _, ...typed } = food(9, picture('IIII'));
  await p.store.logFoods([{ ...typed, quantityMultiplier: 1 }], date, mealType.id);
  await p.store.sync();
  const queued = p.store.getSnapshot().operations.find((op) => op.domain === 'food_items')!;
  const uploaded = foodSchema.parse(queued.payload);
  at.foods.set(uploaded.id, uploaded);
  at.log(409, uploaded.id);
  await p.store.refresh('logs', date, true);
  assert.equal(at.photoReads.length, 0);
  assert.equal(p.shown().get(uploaded.id), picture('IIII'));
  p.store.cancel();
});

/** A day with one food the phone does not hold, read while the photo read misbehaves. */
async function newFoodThen(arrange: (at: ReturnType<typeof server>, foodId: string) => void) {
  const at = server();
  const p = phone(at);
  await p.start();
  const f = food(7, picture('GGGG'));
  at.foods.set(f.id, f);
  at.log(407, f.id);
  arrange(at, f.id);
  const before = at.fullReads();
  await p.store.refresh('logs', date, true);
  assert.equal(at.photoReads.length, 1);
  assert.equal(at.fullReads() - before, 1, 'one read without the option');
  assert.deepEqual(p.shown(), all(at));
  assert.equal(p.store.getSnapshot().errors[`logs:${date}`], undefined);
  p.store.cancel();
}

test('a food the photo read leaves out is read whole instead', () =>
  newFoodThen((at, foodId) => at.unlisted.add(foodId)));

for (const status of [404, 429, 500]) {
  test(`a photo read answered ${status} is read whole instead`, () =>
    newFoodThen((at) => at.failPhotos(new ApiError(status))));
}

test('a save made while the pictures are on their way is not covered by the older answer', async () => {
  const at = server();
  const p = phone(at);
  await p.start();
  const f = food(7, picture('GGGG'));
  at.foods.set(f.id, f);
  at.log(407, f.id);
  let release = () => {};
  at.holdPhotos(new Promise<void>((resolve) => (release = resolve)));
  const savedAt = p.store.getSnapshot().savedAt[`logs:${date}`];
  const reading = p.store.refresh('logs', date, true);
  for (let i = 0; i < 200 && !at.photoReads.length; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(at.photoReads.length, 1, 'the picture read is in flight');
  await p.store.logFoods(
    [{ ...at.foods.get(id(201))!, quantityMultiplier: 3 }],
    date,
    mealType.id,
  );
  release();
  at.holdPhotos(null);
  await reading;
  assert.equal(p.shown().has(f.id), false, 'the answer read before the save is dropped');
  assert.ok(p.store.view(date).logs.some((l) => l.quantityMultiplier === 3));
  assert.equal(p.store.getSnapshot().savedAt[`logs:${date}`], savedAt);
  await p.store.refresh('logs', date, true);
  assert.equal(p.shown().get(f.id), picture('GGGG'));
  p.store.cancel();
});
