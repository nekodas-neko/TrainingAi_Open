// #4791 item 1.3: publishes close together wake readers once. Only the wake-up is spread: the
// snapshot is current at every step, and every change reaches the phone's storage first and in order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PUBLISH_WINDOW_MS } from '../src/features/nutrition/data/NutritionStore.ts';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const entry = (n = 1) => ({ ...rice, quantityMultiplier: n });
const pause = (ms = PUBLISH_WINDOW_MS * 3) => new Promise((resolve) => setTimeout(resolve, ms));

async function loggedFood(window?: number) {
  const t = setup(undefined, window);
  await t.open();
  await pause();
  let wakes = 0;
  t.store.subscribe(() => wakes++);
  await t.store.logFoods([entry()], date, mealType.id);
  await t.store.sync();
  await t.settle();
  await pause();
  const state = t.store.getSnapshot();
  t.store.cancel();
  return { wakes, state, t };
}

test('one logged food wakes readers twice, not once per step, and ends in the same state', async () => {
  const every = await loggedFood(0);
  const joined = await loggedFood();
  console.log(`wakes for one logged food: ${every.wakes} before, ${joined.wakes} now`);
  assert.equal(every.wakes, 13);
  // Pinned exactly so a regression shows: the first publish at once, the rest in one wake-up.
  assert.equal(joined.wakes, 2);
  assert.deepEqual(joined.state, every.state, 'the same final state');
  assert.deepEqual([...joined.t.disk], [...every.t.disk], 'the same bytes on the phone');
});

test('a reader woken late still reads the newest snapshot, and the last publish always wakes', async () => {
  const t = setup();
  await t.open();
  await pause();
  const seen: number[] = [];
  t.store.subscribe(() => seen.push(t.store.getSnapshot().operations.length));
  await t.store.logFoods([entry()], date, mealType.id);
  await t.store.logFoods([entry(2)], date, mealType.id);
  const newest = t.store.getSnapshot().operations.length;
  assert.ok(newest > seen[0], 'the snapshot is current at once, ahead of the first wake-up');
  assert.equal(seen.length, 1, 'the second food did not wake it yet');
  await pause();
  // The upload runs in the background, so the queue has moved on; the last wake-up saw its end.
  assert.equal(seen.at(-1), t.store.getSnapshot().operations.length, 'the woken reader ends on the newest state');
  t.store.cancel();
});

// Offline: nothing syncs. Log, edit, delete, then close and reopen. The storage must hold the same
// bytes after every step as it does when readers are woken at every publish.
test('offline log, edit, delete and reopen write the same bytes in the same order', async () => {
  async function probe(window?: number) {
    const t = setup(undefined, window);
    await t.open();
    const writes: string[] = [];
    t.onWrite(() => writes.push(JSON.stringify([...t.disk])));
    await t.store.logFoods([entry(), entry(2)], date, mealType.id);
    const [first, second] = t.store.view(date).logs;
    await t.store.editLog(first, 3);
    await t.store.removeLogs([second]);
    await pause();
    const operations = t.store.getSnapshot().operations;
    t.store.cancel();
    const again = t.reopen();
    await again.initialize();
    const reopened = again.getSnapshot().operations;
    again.cancel();
    return { writes, operations: operations.map((o) => o.payload), reopened: reopened.map((o) => o.payload) };
  }
  const every = await probe(0);
  const joined = await probe();
  assert.ok(every.writes.length >= 3);
  assert.deepEqual(joined.writes, every.writes, 'every write, in order, with the same content');
  assert.deepEqual(joined.operations, every.operations);
  assert.deepEqual(joined.reopened, every.reopened, 'the reopened phone holds the same queue');
  assert.equal(joined.reopened.length, joined.operations.length, 'nothing was lost on reopen');
});

test('going to the background wakes readers at once with a change still held in the window (#4818)', async () => {
  const t = setup();
  await t.open();
  await pause();
  const seen: number[] = [];
  t.store.subscribe(() => seen.push(t.store.getSnapshot().operations.length));
  await t.store.logFoods([entry()], date, mealType.id);
  await t.store.logFoods([entry(2)], date, mealType.id);
  assert.equal(seen.length, 1, 'the second food is held in the window');
  t.store.announceNow();
  assert.equal(seen.length, 2, 'woken now, without waiting for the timer');
  assert.equal(seen.at(-1), t.store.getSnapshot().operations.length);
  t.store.announceNow();
  assert.equal(seen.length, 2, 'nothing held: no extra wake');
  t.store.cancel();
});

test('the provider wakes readers when the app goes to the background, and the logger builds drafts from the latest value (#4818)', async () => {
  const { readFileSync } = await import('node:fs');
  const provider = readFileSync(new URL('../src/features/nutrition/data/NutritionProvider.tsx', import.meta.url), 'utf8');
  assert.match(provider, /if \(state !== 'active'\) \{\s*relay\.flush\(\);[\s\S]*?store\?\.announceNow\(\);/);
  const logger = readFileSync(new URL('../src/features/nutrition/components/FoodLogger.tsx', import.meta.url), 'utf8');
  const review = logger.slice(logger.indexOf('function review('), logger.indexOf('step: \'review\' as const'));
  assert.match(review, /const base = latestDraft\.current\.value;/);
  assert.doesNotMatch(review, /\.\.\.d,/);
  const build = logger.slice(logger.indexOf('build: (scans) =>'), logger.indexOf('savingResult = true;'));
  assert.doesNotMatch(build, /\.\.\.d,/);
});
