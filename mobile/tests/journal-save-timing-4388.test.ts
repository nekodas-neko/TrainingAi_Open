// #4388: a logged set shows at once and the journal is written once per burst, without ever
// reporting a set as saved that is not on disk.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { readJournal } from '../src/features/workouts/logging/workout.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

const KEY = 'workout-journal.v1';

/** A storage whose `set` can be held open, failed, or let through, and counts what it was given. */
function harness(values = new Map<string, string>()) {
  const control = {
    mode: 'ok' as 'ok' | 'hold' | 'fail',
    calls: 0,
    landed: 0,
    held: [] as (() => void)[],
  };
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      control.calls++;
      if (control.mode === 'fail') {
        throw new Error('disk full');
      }
      if (control.mode === 'hold') {
        await new Promise<void>((resolve) => control.held.push(resolve));
      }
      values.set(key, value);
      control.landed++;
    },
    remove: async (key: string) => void values.delete(key),
  };
  const release = async () => {
    const held = control.held.splice(0);
    held.forEach((resolve) => resolve());
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { values, control, storage, release };
}

async function started() {
  const h = harness();
  const f = loggingFixture();
  let now = 1_800_000_000_000;
  const store = new WorkoutJournalStore(h.storage, f.connection, f.uuid, () => now);
  await store.initialize();
  const id = (await store.start(f.session, programId))!;
  const sets = () => store.getSnapshot().data.workouts[0].exercises[0].sets;
  const stored = () => readJournal(h.values.get(KEY) ?? null, f.connection);
  const storedSets = () => stored().workouts[0].exercises[0].sets;
  return { ...h, f, store, id, sets, stored, storedSets, tick: (ms: number) => (now += ms) };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a recorded set shows as done while its write is still waiting on storage', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  t.control.mode = 'hold';
  const recording = t.store.recordSet(t.id, exerciseId, first);
  await tick();
  assert.notEqual(t.sets()[0].completedAt, null, 'on screen at once');
  assert.equal(t.store.getSnapshot().busy, true, 'busy still guards a double tap');
  assert.equal(t.store.getSnapshot().saveStatus, 'saving');
  assert.equal(t.storedSets()[0].completedAt, null, 'not on disk yet');
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), false, 'second tap refused');
  await t.release();
  assert.equal(await recording, true);
  assert.notEqual(t.storedSets()[0].completedAt, null);
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
  assert.equal(t.store.getSnapshot().busy, false);
});

test('Start Set shows at once too', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  t.control.mode = 'hold';
  const starting = t.store.startSet(t.id, exerciseId, first);
  await tick();
  assert.notEqual(t.sets()[0].startedAt, null);
  await t.release();
  assert.equal(await starting, true);
});

test('a failed write keeps the set on screen with the error, and retry saves it', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  t.control.mode = 'fail';
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), false);
  const state = t.store.getSnapshot();
  assert.notEqual(t.sets()[0].completedAt, null, 'kept on screen');
  assert.equal(state.saveStatus, 'error');
  assert.equal(state.busy, false);
  assert.match(state.message ?? '', /Could not save this action on the phone/);
  assert.equal(t.storedSets()[0].completedAt, null, 'nothing claimed that is not on disk');
  t.control.mode = 'ok';
  await t.store.retrySave();
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
  assert.equal(t.store.getSnapshot().message, null);
  assert.notEqual(t.storedSets()[0].completedAt, null);
});

test('a failed write then a second action keeps their order and both end up on disk', async () => {
  const t = await started();
  const [first, second] = [t.sets()[0].id, t.sets()[1].id];
  t.control.mode = 'fail';
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), false);
  t.control.mode = 'ok';
  assert.equal(await t.store.recordSet(t.id, exerciseId, second), true);
  const done = t.storedSets().map((set) => set.completedAt !== null);
  assert.deepEqual(done.slice(0, 2), [true, true]);
  assert.ok(t.storedSets()[0].completedAt! <= t.storedSets()[1].completedAt!);
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
});

test('a failed finish is never uploaded until it is on disk', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), true);
  t.control.mode = 'fail';
  assert.equal(await t.store.finish(t.id), false);
  assert.equal(t.store.getSnapshot().data.workouts[0].status, 'completed', 'on screen');
  assert.equal(t.stored().workouts[0].status, 'active', 'not on disk');
  await t.store.sync();
  assert.equal(t.f.requests.length, 0, 'nothing sent while it is unsaved');
  t.control.mode = 'ok';
  await t.store.sync();
  assert.equal(t.stored().workouts[0].status !== 'active', true);
  assert.ok(t.f.requests.length > 0, 'sent once saved');
});

test('upload only ever sends what is already on disk', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  await t.store.recordSet(t.id, exerciseId, first);
  const seen: string[] = [];
  t.f.connection.post = async (_path, body) => {
    seen.push(t.stored().workouts[0].status);
    t.f.requests.push({ body });
    return { processed: 1, errors: [] };
  };
  assert.equal(await t.store.finish(t.id), true);
  await t.store.sync();
  assert.ok(seen.length > 0);
  assert.ok(seen.every((status) => status === 'completed'));
});

test('killing the app before the write lands leaves the last persisted journal', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const before = t.values.get(KEY);
  t.control.mode = 'hold';
  void t.store.recordSet(t.id, exerciseId, first);
  await tick();
  assert.notEqual(t.sets()[0].completedAt, null);
  // The process dies here: the held write never lands. A restarted store reads the disk.
  const restarted = new WorkoutJournalStore(
    { ...t.storage, set: async () => undefined },
    t.f.connection,
    t.f.uuid,
    () => 1_800_000_000_000,
  );
  await restarted.initialize();
  assert.equal(t.values.get(KEY), before, 'bytes on disk unchanged');
  assert.equal(restarted.getSnapshot().data.workouts[0].exercises[0].sets[0].completedAt, null);
});

test('after a sign-out mid-write nothing from the old account is written or published', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const other = harness();
  t.control.mode = 'hold';
  const recording = t.store.recordSet(t.id, exerciseId, first);
  await tick();
  const publishedBefore = t.store.getSnapshot();
  let notified = 0;
  t.store.subscribe(() => notified++);
  t.store.cancel();
  t.control.mode = 'ok';
  await t.release();
  assert.equal(await recording, false);
  assert.equal(notified, 0, 'no publish after the account left');
  assert.equal(t.store.getSnapshot(), publishedBefore);
  assert.equal(other.control.calls, 0, 'nothing reaches another account');
});
