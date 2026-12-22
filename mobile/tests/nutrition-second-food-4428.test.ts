// #4428: a second food logged while the first is being confirmed is not an error, and uploads
// with the same flush, not on the next 60-second tick.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) {
    await tick();
  }
  assert.ok(done(), 'the condition was never met');
}
const entry = { ...rice, quantityMultiplier: 1 };

test('a food logged while the first is read back raises no banner and uploads in the same flush', async () => {
  const t = setup();
  await t.open();
  let release = () => {};
  t.hold(new Promise<void>((resolve) => (release = resolve)));
  const before = t.count('/api/nutrition/food-logs', { date });
  await t.store.logFoods([entry], date, mealType.id);
  await until(() => t.pushes() === 1 && t.count('/api/nutrition/food-logs', { date }) > before);
  // A's confirmation read is in flight; B changes the day under it.
  await t.store.logFoods([{ ...entry, quantityMultiplier: 2 }], date, mealType.id);
  release();
  t.hold(null);
  await t.store.sync();
  const state = t.store.getSnapshot();
  assert.equal(state.error, null);
  assert.equal(t.pushes(), 2);
  assert.equal(state.operations.length, 0);
  assert.equal(state.http.length, 0);
  assert.equal(t.logs.length, 2);
  t.store.cancel();
});

test('a food queued as a flush finishes is uploaded by that flush, with no timer', async () => {
  // Acts on the step between two publishes, so readers are woken at every one (window 0).
  const t = setup(undefined, 0);
  await t.open();
  let queued = false;
  // The moment the last of A's queued changes is confirmed and both queues are empty, B is logged.
  t.store.subscribe(() => {
    const state = t.store.getSnapshot();
    if (
      !queued &&
      state.syncing &&
      t.pushes() === 1 &&
      state.operations.length === 0 &&
      state.http.length === 0
    ) {
      queued = true;
      void t.store.logFoods([{ ...entry, quantityMultiplier: 3 }], date, mealType.id);
    }
  });
  await t.store.logFoods([entry], date, mealType.id);
  await until(() => queued && !t.store.getSnapshot().syncing);
  await t.store.sync();
  assert.equal(t.pushes(), 2);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  assert.equal(t.store.getSnapshot().error, null);
  t.store.cancel();
});

test('a read that is overtaken every time ends in a deferred retry, not a spin or a banner', async () => {
  const t = setup();
  await t.open();
  let writes = 0;
  // Every read of the day is overtaken: a change lands while it is in flight.
  const original = t.store.refresh.bind(t.store);
  (t.store as unknown as { refresh: typeof original }).refresh = async (kind, day, manual) => {
    if (kind === 'logs') {
      writes++;
      (t.store as unknown as { revision: number }).revision++;
      return undefined;
    }
    return original(kind, day, manual);
  };
  await t.store.logFoods([entry], date, mealType.id);
  await t.store.sync();
  const state = t.store.getSnapshot();
  assert.equal(state.error, null, 'not shown as a failure');
  assert.ok(writes > 1 && writes <= 15, `${writes} reads: bounded`);
  assert.ok(state.operations.length > 0, 'left queued for the next sync');
  t.store.cancel();
});

test('a real failed read still shows the banner', async () => {
  const t = setup();
  await t.open();
  const original = t.connection.get;
  t.connection.get = async (path, query) => {
    if (path.endsWith('food-logs')) {
      throw new Error('offline');
    }
    return original(path, query);
  };
  await t.store.logFoods([entry], date, mealType.id);
  await t.store.sync();
  assert.match(t.store.getSnapshot().error ?? '', /Saved on this phone/);
  t.store.cancel();
});

test('a confirmation read that lands while the second food is being saved shows no error at any moment', async () => {
  const t = setup();
  await t.open();
  const seen: string[] = [];
  t.store.subscribe(() => {
    const state = t.store.getSnapshot();
    seen.push(...Object.keys(state.errors), ...(state.error ? [state.error] : []));
  });
  let releaseRead = () => {};
  t.hold(new Promise<void>((resolve) => (releaseRead = resolve)));
  const before = t.count('/api/nutrition/food-logs', { date });
  await t.store.logFoods([entry], date, mealType.id);
  await until(() => t.pushes() === 1 && t.count('/api/nutrition/food-logs', { date }) > before);
  // B's save is still being written to the phone when A's confirmation read comes back: the read
  // is written behind B's save and finds the day has moved on under it.
  let releaseWrites = () => {};
  t.holdWrites(new Promise<void>((resolve) => (releaseWrites = resolve)));
  const second = t.store.logFoods([{ ...entry, quantityMultiplier: 2 }], date, mealType.id);
  for (let i = 0; i < 5; i++) {
    await tick();
  }
  releaseRead();
  t.hold(null);
  for (let i = 0; i < 5; i++) {
    await tick();
  }
  releaseWrites();
  t.holdWrites(null);
  await second;
  await t.store.sync();
  const state = t.store.getSnapshot();
  assert.deepEqual(seen, [], 'an overtaken read is not an error the person is shown');
  assert.equal(t.pushes(), 2);
  assert.equal(state.operations.length, 0);
  assert.equal(t.logs.length, 2);
  t.store.cancel();
});
