// #4429: a logged food is one push and one read of its day; the un-skip is queued only when it is
// needed; a delete of a log the server never saw sends nothing; a refused change in a batch is
// counted against itself alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(done: () => boolean) {
  for (let i = 0; i < 400 && !done(); i++) {
    await tick();
  }
  assert.ok(done(), 'the condition was never met');
}
const entry = (n = 1) => ({ ...rice, quantityMultiplier: n });
const logsPath = '/api/nutrition/food-logs';
const day = (offset: number) => shiftDateStr(date, offset);

test('three foods logged to one meal are one push and no meal-status post', async () => {
  const t = setup();
  await t.open();
  await t.store.refresh('mealStatuses', date);
  await t.store.logFoods([entry(1), entry(2), entry(3)], date, mealType.id);
  await t.store.sync();
  assert.equal(t.pushes(), 1);
  assert.deepEqual(t.batchSizes, [3]);
  assert.equal(t.statusPosts(), 0);
  assert.equal(t.logs.length, 3);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  assert.equal(t.store.getSnapshot().http.length, 0);
  t.store.cancel();
});

test('logging into a skipped meal still un-skips it: a skip the phone has read', async () => {
  const t = setup();
  await t.open();
  await t.store.setMealSkipped(mealType.id, date, true);
  await t.store.sync();
  assert.equal(t.statusPosts(), 1);
  assert.equal((t.choices.get(`${date}:${mealType.id}`) as { skipped: boolean }).skipped, true);
  await t.store.logFoods([entry()], date, mealType.id);
  await t.store.sync();
  assert.equal(t.statusPosts(), 2);
  assert.equal((t.choices.get(`${date}:${mealType.id}`) as { skipped: boolean }).skipped, false);
  t.store.cancel();
});

test('logging into a skipped meal still un-skips it: a skip still queued', async () => {
  const t = setup();
  await t.open();
  await t.store.refresh('mealStatuses', date);
  let release = () => {};
  t.holdStatus(new Promise<void>((resolve) => (release = resolve)));
  await t.store.setMealSkipped(mealType.id, date, true);
  await tick();
  await t.store.logFoods([entry()], date, mealType.id);
  const queued = t.store.getSnapshot().http.filter((op) => op.kind === 'meal-status');
  assert.deepEqual(queued.map((op) => op.payload.skipped), [false]);
  release();
  t.holdStatus(null);
  await t.store.sync();
  assert.equal((t.choices.get(`${date}:${mealType.id}`) as { skipped: boolean }).skipped, false);
  assert.equal(t.store.getSnapshot().http.length, 0);
  assert.equal(t.logs.length, 1);
  t.store.cancel();
});

test('logging into a meal whose statuses the phone never read still queues the un-skip', async () => {
  const t = setup();
  await t.open();
  assert.ok(!t.store.getSnapshot().loaded.includes('mealStatuses:' + date));
  await t.store.logFoods([entry()], date, mealType.id);
  await t.store.sync();
  assert.equal(t.statusPosts(), 1);
  t.store.cancel();
});

test('a batch of five with the third refused: four acknowledged, one counted, one read of the day', async () => {
  let clock = Date.now();
  const t = setup(() => clock);
  await t.open();
  await t.store.refresh('mealStatuses', date);
  let release = () => {};
  t.holdPush(new Promise<void>((resolve) => (release = resolve)));
  const before = t.count(logsPath, { date });
  await t.store.logFoods([1, 2, 3, 4, 5].map(entry), date, mealType.id);
  const third = t.store.getSnapshot().operations[2];
  t.refuse.add(String(third.payload.id));
  release();
  t.holdPush(null);
  await t.store.sync();
  assert.equal(t.pushes(), 1);
  assert.equal(t.count(logsPath, { date }) - before, 1, 'the day is read back once');
  assert.equal(t.logs.length, 4);
  const state = t.store.getSnapshot();
  assert.deepEqual(state.operations.map((op) => op.id), [third.id]);
  assert.equal(state.operations[0].rejected?.attempts, 1);
  // The screen keeps all five, and the total does not dip.
  assert.equal(t.store.view(date).logs.length, 5);
  // Four more refusals set it aside alone; the four others never go again.
  for (let n = 0; n < 4; n++) {
    clock += 3_600_000; // past each back-off
    await t.store.sync();
  }
  assert.equal(t.store.failed().length, 1);
  assert.equal(t.logs.length, 4);
  assert.equal(t.store.view(date).logs.length, 5);
  t.store.cancel();
});

test('a lost answer: the retry sends the same ids and the server ends with one of each', async () => {
  const t = setup();
  await t.open();
  t.loseNextAnswer();
  await t.store.logFoods([entry(1), entry(2), entry(3)], date, mealType.id);
  await t.store.sync();
  assert.equal(t.logs.length, 3, 'the server wrote them');
  assert.equal(t.store.getSnapshot().operations.length, 3, 'the phone still holds all three');
  assert.equal(t.store.view(date).logs.length, 3);
  await t.store.sync();
  assert.equal(t.logs.length, 3);
  assert.deepEqual(t.sentIds.slice(0, 3), t.sentIds.slice(3, 6));
  assert.equal(t.store.getSnapshot().operations.length, 0);
  t.store.cancel();
});

test('a log created and deleted before its first push sends nothing', async () => {
  const t = setup();
  await t.open();
  let release = () => {};
  t.holdPush(new Promise<void>((resolve) => (release = resolve)));
  await t.store.logFoods([entry(1)], date, mealType.id); // in flight, held
  await until(() => t.store.getSnapshot().syncing);
  await t.store.logFoods([entry(2)], date, mealType.id); // waits for the next pass
  const second = t.store.getSnapshot().operations[1];
  assert.equal(second.unseen, true);
  await t.store.removeLogs(t.store.view(date).logs.filter((l) => l.id === second.payload.id));
  assert.equal(t.store.getSnapshot().operations.length, 1, 'the create and its delete are gone');
  release();
  t.holdPush(null);
  await t.store.sync();
  assert.ok(!t.sentIds.includes(second.id));
  assert.equal(t.logs.length, 1);
  assert.equal(t.store.view(date).logs.length, 1);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  t.store.cancel();
});

test('a log deleted while its create is in flight: the delete is sent after it', async () => {
  const t = setup();
  await t.open();
  let release = () => {};
  t.holdPush(new Promise<void>((resolve) => (release = resolve)));
  await t.store.logFoods([entry(1)], date, mealType.id);
  await until(() => t.store.getSnapshot().syncing);
  await tick();
  const create = t.store.getSnapshot().operations[0];
  await t.store.removeLogs(t.store.view(date).logs);
  assert.equal(t.store.getSnapshot().operations.length, 2, 'the delete waits behind the create');
  release();
  t.holdPush(null);
  await t.store.sync();
  assert.equal(t.sentIds[0], create.id);
  assert.equal(t.sentIds.length, 2);
  assert.equal(t.logs.length, 0, 'the server ends without it');
  assert.equal(t.store.getSnapshot().operations.length, 0);
  t.store.cancel();
});

test('a new food and its log go in one batch, food first', async () => {
  const t = setup();
  await t.open();
  let release = () => {};
  t.holdPush(new Promise<void>((resolve) => (release = resolve)));
  await t.store.logFoods(
    [{ ...rice, id: undefined, name: 'Porridge oats', calories: 380, quantityMultiplier: 1 }],
    date,
    mealType.id,
  );
  const ops = t.store.getSnapshot().operations;
  assert.deepEqual(ops.map((op) => op.domain), ['food_items', 'food_logs']);
  release();
  t.holdPush(null);
  await t.store.sync();
  assert.equal(t.pushes(), 1);
  assert.deepEqual(t.sentIds, ops.map((op) => op.id));
  assert.equal(t.foods.length, 2);
  assert.equal(t.logs.length, 1);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  t.store.cancel();
});

test('150 operations over three days: in order, within the limit, one read a push', async () => {
  const t = setup();
  await t.open();
  const post = t.connection.post;
  t.connection.post = async () => {
    throw new Error('offline');
  };
  const days = [
    [date, 120],
    [day(1), 20],
    [day(2), 10],
  ] as const;
  const queued: string[] = [];
  for (const [d, count] of days) {
    await t.store.logFoods(
      Array.from({ length: count }, (_, n) => entry(1 + (n % 5) / 10)),
      d,
      mealType.id,
    );
  }
  queued.push(...t.store.getSnapshot().operations.map((op) => op.id));
  assert.equal(queued.length, 150);
  t.connection.post = post;
  await t.store.sync(); // joins the flush that failed offline
  await t.store.sync();
  assert.deepEqual(t.sentIds, queued, 'the queue order, each id once');
  assert.ok(t.batchSizes.every((size) => size <= 100));
  assert.deepEqual(t.batchSizes, [100, 20, 20, 10]);
  assert.equal(t.logs.length, 150);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  for (const [d, count] of days) {
    assert.equal(t.logs.filter((l) => l.date === d).length, count);
    await t.store.refresh('logs', d, true);
    assert.equal(t.store.view(d).logs.length, count);
  }
  t.store.cancel();
});

test('a second food logged while a meal-status post is in flight uploads with no further sync', async () => {
  const t = setup();
  await t.open();
  await t.store.refresh('mealStatuses', date);
  let release = () => {};
  t.holdStatus(new Promise<void>((resolve) => (release = resolve)));
  await t.store.setMealSkipped(mealType.id, date, true);
  await tick();
  await t.store.logFoods([entry()], date, mealType.id);
  release();
  t.holdStatus(null);
  await until(
    () =>
      !t.store.getSnapshot().syncing &&
      t.store.getSnapshot().operations.length === 0 &&
      t.store.getSnapshot().http.length === 0,
  );
  assert.equal(t.logs.length, 1);
  assert.equal(t.store.getSnapshot().error, null);
  t.store.cancel();
});

// Review of #4440: the flush read what to send before the write that clears `unseen`. A delete
// already waiting to be written ran ahead of that write, dropped the create as never sent, and
// the flush then sent the create anyway: the server kept a log the person had deleted.
for (const nth of [1, 2, 3, 4, 5, 6]) {
  test(`a delete tapped during storage write ${nth} after a batch is acknowledged never leaves the log on the server`, async () => {
    const t = setup();
    await t.open();
    let release = () => {};
    t.holdPush(new Promise<void>((resolve) => (release = resolve)));
    await t.store.logFoods([entry(1)], date, mealType.id); // in flight, held
    await until(() => t.store.getSnapshot().syncing);
    await t.store.logFoods([entry(2)], date, mealType.id); // queued behind it, never sent
    const second = t.store.getSnapshot().operations[1];
    const doomed = t.store.view(date).logs.filter((l) => l.id === second.payload.id);
    assert.equal(doomed.length, 1);
    let writes = 0;
    let removal: Promise<void> | null = null;
    t.onWrite(() => {
      if (++writes === nth && !removal) {
        removal = t.store.removeLogs(doomed);
      }
    });
    release();
    t.holdPush(null);
    await t.store.sync();
    t.onWrite(null);
    // A flush that finished in fewer writes than `nth`: the delete is an ordinary later one.
    removal ??= t.store.removeLogs(doomed);
    await removal;
    await t.store.sync();
    assert.equal(t.logs.length, 1, 'the server holds only the food that was kept');
    assert.ok(!t.logs.some((log) => log.id === second.payload.id));
    assert.equal(t.store.view(date).logs.length, 1, 'and so does the day on the phone');
    assert.equal(t.store.getSnapshot().operations.length, 0);
    t.store.cancel();
  });
}
