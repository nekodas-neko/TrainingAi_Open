// #4778: a wheel scroll writes the workout journal once or twice, not once per row. Edits made
// while a write is in flight join one pending write that reads the newest state when it starts;
// nothing waits on a timer, and field edits are no longer refused while an action is saving.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { readJournal } from '../src/features/workouts/logging/workout.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

const KEY = 'workout-journal.v1';
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A storage whose `set` can be held, and that dies (throws, writes nothing) from its Nth call. */
function harness(values = new Map<string, string>()) {
  const control = {
    hold: false,
    dieAt: 0,
    calls: 0,
    held: [] as (() => void)[],
  };
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      control.calls++;
      if (control.dieAt > 0 && control.calls >= control.dieAt) {
        throw new Error('process killed');
      }
      if (control.hold) {
        await new Promise<void>((resolve) => control.held.push(resolve));
      }
      values.set(key, value);
    },
    remove: async (key: string) => void values.delete(key),
  };
  const release = async () => {
    control.held.splice(0).forEach((resolve) => resolve());
    await tick();
  };
  return { values, control, storage, release };
}

async function started(h = harness()) {
  const f = loggingFixture();
  const store = new WorkoutJournalStore(h.storage, f.connection, f.uuid, () => 1_800_000_000_000);
  await store.initialize();
  const id = (await store.start(f.session, programId))!;
  const sets = () => store.getSnapshot().data.workouts[0].exercises[0].sets;
  const storedSets = () =>
    readJournal(h.values.get(KEY) ?? null, f.connection).workouts[0].exercises[0].sets;
  return { ...h, f, store, id, sets, storedSets, first: () => sets()[0].id };
}

test('a 20-edit burst where each edit lands while a write is in flight makes at most two writes, the last holding the final value', async () => {
  const t = await started();
  const before = t.control.calls;
  t.control.hold = true;
  const edits: Promise<boolean>[] = [];
  for (let i = 0; i < 20; i++) {
    edits.push(t.store.updateSet(t.id, exerciseId, t.first(), 'weight', String(40 + i)));
    await tick();
  }
  assert.equal(t.sets()[0].weight, '59', 'every detent shows at once');
  assert.equal(t.control.calls - before, 1, 'one in flight, the rest pending');
  t.control.hold = false;
  await t.release();
  await Promise.all(edits);
  assert.ok(t.control.calls - before <= 2, `writes: ${t.control.calls - before}`);
  assert.equal(t.storedSets()[0].weight, '59', 'the last write holds the final value');
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
});

test('edits made while an action is saving are not refused and join one pending write', async () => {
  const t = await started();
  t.control.hold = true;
  const logging = t.store.recordSet(t.id, exerciseId, t.sets()[0].id);
  await tick();
  assert.equal(t.store.getSnapshot().busy, true);
  const before = t.control.calls;
  const edits = Array.from({ length: 20 }, (_, i) =>
    t.store.updateSet(t.id, exerciseId, t.sets()[1].id, 'weight', String(30 + i)),
  );
  await tick();
  assert.equal(t.sets()[1].weight, '49', 'shown at once, not refused');
  t.control.hold = false;
  await t.release();
  await t.release();
  assert.equal(await logging, true);
  assert.deepEqual(await Promise.all(edits), Array(20).fill(true));
  assert.ok(t.control.calls - before <= 2, `writes after the action: ${t.control.calls - before}`);
  assert.equal(t.storedSets()[1].weight, '49');
  assert.notEqual(t.storedSets()[0].completedAt, null);
});

for (const dieAt of [1, 2, 3, 4, 5]) {
  test(`storage dying at write ${dieAt} of a burst loses only edits after the last completed write`, async () => {
    const t = await started();
    const preBurst = t.sets()[0].weight;
    const base = t.control.calls;
    t.control.dieAt = base + dieAt;
    const written: string[] = [];
    const set = t.storage.set;
    t.storage.set = async (key: string, value: string) => {
      await set(key, value);
      written.push(
        readJournal(value, t.f.connection).workouts[0].exercises[0].sets[0].weight,
      );
    };
    // Each write is held for a few edits, so every edit lands while one is in flight.
    t.control.hold = true;
    for (let i = 0; i < 20; i++) {
      void t.store.updateSet(t.id, exerciseId, t.first(), 'weight', String(40 + i));
      await tick();
      if (i % 3 === 2) await t.release();
    }
    t.control.hold = false;
    await t.release();
    await t.release();
    const reopened = new WorkoutJournalStore(t.storage, t.f.connection, t.f.uuid);
    await reopened.initialize();
    const weight = reopened.getSnapshot().data.workouts[0].exercises[0].sets[0].weight;
    assert.equal(weight, written.at(-1) ?? preBurst, 'the last completed write, whole');
    assert.equal(written.length, Math.min(dieAt - 1, written.length));
    const numbers = written.map(Number);
    assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), 'never goes backwards');
    assert.equal(t.store.getSnapshot().data.workouts[0].exercises[0].sets[0].weight, '59');
    assert.equal(t.store.getSnapshot().saveStatus, 'error', 'the unsaved edit is reported');
  });
}

test('Log Set while a write is pending saves the latest field values with the set', async () => {
  const t = await started();
  t.control.hold = true;
  void t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '41');
  await tick();
  void t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '42');
  void t.store.updateSet(t.id, exerciseId, t.first(), 'reps', '8');
  await tick();
  const logging = t.store.recordSet(t.id, exerciseId, t.first());
  await tick();
  t.control.hold = false;
  await t.release();
  await t.release();
  assert.equal(await logging, true);
  const stored = t.storedSets()[0];
  assert.equal(stored.weight, '42');
  assert.equal(stored.reps, '8');
  assert.notEqual(stored.completedAt, null);
});

test('syncing (what backgrounding and resume call) waits for the pending write to reach disk', async () => {
  const t = await started();
  t.control.hold = true;
  void t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '41');
  await tick();
  void t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '47');
  await tick();
  let done = false;
  const syncing = t.store.sync().then(() => (done = true));
  await tick();
  assert.equal(done, false, 'still waiting on the held write');
  t.control.hold = false;
  await t.release();
  await t.release();
  await syncing;
  assert.equal(t.storedSets()[0].weight, '47');
});

test('there is no timer in the write path', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../src/features/workouts/logging/WorkoutJournalStore.ts', import.meta.url),
    'utf8',
  );
  const enqueue = source.slice(source.indexOf('private enqueue('), source.indexOf('retrySave'));
  assert.doesNotMatch(enqueue, /setTimeout|setInterval/);
});

test('while Log Set saves, an edit aimed at the set being logged is refused and the set keeps its tap-time values', async () => {
  const t = await started();
  await t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '60');
  t.control.hold = true;
  const logging = t.store.recordSet(t.id, exerciseId, t.first());
  await tick();
  assert.equal(t.store.getSnapshot().busy, true);
  const stale = t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '99');
  const open = t.store.updateSet(t.id, exerciseId, t.sets()[1].id, 'weight', '35');
  await tick();
  assert.equal(t.sets()[0].weight, '60', 'the logged set is not rewritten in memory');
  assert.equal(t.sets()[1].weight, '35', 'the next set still takes edits');
  t.control.hold = false;
  await t.release();
  await t.release();
  assert.equal(await logging, true);
  assert.equal(await stale, false);
  assert.equal(await open, true);
  assert.equal(t.storedSets()[0].weight, '60', 'nor on disk');
  assert.notEqual(t.storedSets()[0].completedAt, null);
  assert.equal(t.storedSets()[1].weight, '35');
  // Once the save lands, correcting a recorded set works as before.
  assert.equal(await t.store.updateSet(t.id, exerciseId, t.first(), 'weight', '62.5'), true);
  assert.equal(t.storedSets()[0].weight, '62.5');
});
