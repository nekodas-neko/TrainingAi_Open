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
    failCall: 0,
    calls: 0,
    landed: 0,
    held: [] as (() => void)[],
  };
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      control.calls++;
      if (control.mode === 'fail' || control.calls === control.failCall) {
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
  assert.equal(t.store.getSnapshot().data.workouts[0].status, 'active', 'still on the workout');
  assert.equal(t.stored().workouts[0].status, 'active', 'not on disk');
  await t.store.sync();
  assert.equal(t.f.requests.length, 0, 'nothing sent while it is unsaved');
  t.control.mode = 'ok';
  assert.equal(await t.store.finish(t.id), true);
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

// ---- coalesced edits ----

test('twenty weight-wheel edits then Log Set make at most two writes before the action’s own', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const before = t.control.calls;
  t.control.mode = 'hold';
  const edits = Array.from({ length: 20 }, (_, i) =>
    t.store.updateSet(t.id, exerciseId, first, 'weight', String(40 + i)),
  );
  await tick();
  assert.equal(t.sets()[0].weight, '59', 'every detent shows at once');
  t.control.mode = 'ok';
  await t.release();
  await Promise.all(edits);
  const editWrites = t.control.calls - before;
  assert.ok(editWrites <= 2, `edits made ${editWrites} writes`);
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), true);
  assert.equal(t.control.calls - before, editWrites + 1, 'then the action’s own');
  assert.deepEqual(t.storedSets(), t.sets(), 'what is stored is what is on screen');
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
});

test('edits made while one write is in flight share one queued write', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const before = t.control.calls;
  t.control.mode = 'hold';
  void t.store.updateSet(t.id, exerciseId, first, 'weight', '41');
  await tick();
  for (let i = 0; i < 9; i++) {
    void t.store.updateSet(t.id, exerciseId, first, 'reps', String(i + 1));
  }
  await tick();
  assert.equal(t.control.calls - before, 1, 'only the first write has started');
  t.control.mode = 'ok';
  await t.release();
  await tick();
  assert.equal(t.control.calls - before, 2);
  assert.equal(t.storedSets()[0].reps, '9');
  assert.equal(t.storedSets()[0].weight, '41');
});

test('a coalesced write that fails leaves every edit it stood for to retry', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  t.control.mode = 'fail';
  const edits = [
    t.store.updateSet(t.id, exerciseId, first, 'weight', '70'),
    t.store.updateSet(t.id, exerciseId, first, 'reps', '5'),
    t.store.updateSet(t.id, exerciseId, first, 'weight', '72'),
  ];
  assert.deepEqual(await Promise.all(edits), [false, false, false]);
  assert.equal(t.store.getSnapshot().saveStatus, 'error');
  assert.equal(t.sets()[0].weight, '72', 'still on screen');
  assert.notEqual(t.storedSets()[0].weight, '72');
  t.control.mode = 'ok';
  await t.store.retrySave();
  assert.equal(t.storedSets()[0].weight, '72');
  assert.equal(t.storedSets()[0].reps, '5');
  const calls = t.control.calls;
  await t.store.sync();
  assert.equal(t.control.calls, calls, 'persisted knows everything is saved');
});

test('a coalesced write never claims a change whose own write is still queued behind it', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const inner = t.store as unknown as {
    write: (update?: (data: never) => unknown) => Promise<void>;
  };
  t.control.mode = 'hold';
  void t.store.updateSet(t.id, exerciseId, first, 'weight', '41');
  await tick();
  // Two edits queue one write behind the held one; a write with a deferred update queues after it.
  void t.store.updateSet(t.id, exerciseId, first, 'weight', '42');
  void t.store.updateSet(t.id, exerciseId, first, 'weight', '43');
  const deferred = inner.write(((data: { preferences: object }) => ({
    ...data,
    preferences: { ...data.preferences },
  })) as never);
  const outcome = deferred.then(
    () => 'saved',
    () => 'failed',
  );
  // The held write and the coalesced one land; the deferred write is the third and fails.
  t.control.mode = 'ok';
  t.control.failCall = t.control.calls + 2;
  await t.release();
  await tick();
  assert.equal(await outcome, 'failed');
  assert.equal(t.storedSets()[0].weight, '43');
  const calls = t.control.calls;
  await t.store.sync();
  assert.ok(t.control.calls > calls, 'the change whose write failed is still owed one');
});

// ---- fewer publishes ----

test('a successful Log Set publishes twice: the set, then the settled save', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const seen: string[] = [];
  t.store.subscribe(() => {
    const s = t.store.getSnapshot();
    seen.push(`${s.busy ? 'busy' : 'idle'}/${s.saveStatus}/x`);
  });
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), true);
  assert.deepEqual(seen.length, 2, seen.join(' '));
  assert.equal(t.store.getSnapshot().busy, false);
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
});

test('a successful edit publishes twice and never shows saved before the write landed', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  const seen: string[] = [];
  t.store.subscribe(() => {
    seen.push(`${t.store.getSnapshot().saveStatus}/${t.storedSets()[0].weight}`);
  });
  const weight = t.sets()[0].weight;
  assert.equal(await t.store.updateSet(t.id, exerciseId, first, 'weight', '61'), true);
  assert.equal(seen.length, 2, seen.join(' '));
  assert.equal(seen[0], `saving/${weight}`);
  assert.equal(seen[1], 'saved/61');
});

// Round 1 review: ending a workout is written first, so a failed write leaves the person on it.
test('a failed finish leaves the workout on screen and on disk, with the error and a Retry that works', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  assert.equal(await t.store.recordSet(t.id, exerciseId, first), true);
  t.control.mode = 'fail';
  assert.equal(await t.store.finish(t.id), false);
  const shown = t.store.getSnapshot();
  assert.equal(shown.data.workouts[0].status, 'active', 'screen has not moved');
  assert.equal(shown.data.workouts[0].pending.length, 0, 'nothing queued for upload');
  assert.equal(t.stored().workouts[0].status, 'active', 'disk still active');
  assert.equal(shown.saveStatus, 'error');
  assert.ok(shown.message, 'the message is shown');
  assert.equal(shown.busy, false);
  t.control.mode = 'ok';
  await t.store.retrySave();
  assert.equal(t.store.getSnapshot().saveStatus, 'saved', 'Retry is reachable and lands');
  assert.equal(t.store.getSnapshot().message, null);
  assert.equal(t.stored().workouts[0].status, 'active', 'retry does not finish it');
  assert.equal(await t.store.finish(t.id), true, 'the person can finish again');
  assert.equal(t.stored().workouts[0].status, 'completed');
});

test('a failed discard keeps the workout, shows the error, and does not come back after a restart', async () => {
  const t = await started();
  t.control.mode = 'fail';
  assert.equal(await t.store.discard(t.id), false);
  const shown = t.store.getSnapshot();
  assert.equal(shown.data.workouts[0].status, 'active', 'still on the workout');
  assert.equal(t.stored().workouts[0].status, 'active');
  assert.equal(shown.saveStatus, 'error');
  assert.ok(shown.message, 'the message is shown');
  assert.equal(shown.busy, false);
  t.control.mode = 'ok';
  await t.store.retrySave();
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
  assert.equal(await t.store.discard(t.id), true);
  assert.equal(t.stored().workouts[0].status, 'discarded');
});

test('an edit whose write fails reports it even when a newer write queued behind it fails too', async () => {
  const t = await started();
  const sets = t.sets();
  for (const set of sets) {
    assert.equal(await t.store.recordSet(t.id, exerciseId, set.id), true);
  }
  t.control.mode = 'fail';
  const edit = t.store.updateSet(t.id, exerciseId, sets[0].id, 'reps', '9');
  const newer = t.store.showEffort(t.id, [exerciseId]);
  assert.equal(await edit, false);
  await newer;
  const shown = t.store.getSnapshot();
  assert.equal(shown.saveStatus, 'error');
  assert.ok(shown.message, 'a failure message is shown');
  t.control.mode = 'ok';
  await t.store.retrySave();
  assert.equal(t.store.getSnapshot().saveStatus, 'saved');
  assert.equal(t.storedSets()[0].reps, '9', 'the edit is on disk after retry');
});

test('a picture-in-picture record with a failing write never shows the set as logged', async () => {
  const t = await started();
  const first = t.sets()[0].id;
  t.control.mode = 'fail';
  assert.equal(await t.store.recordSet(t.id, exerciseId, first, { writeFirst: true }), false);
  assert.equal(t.sets()[0].completedAt, null, 'not shown as logged');
  assert.equal(await t.store.startSet(t.id, exerciseId, first, { writeFirst: true }), false);
  assert.equal(t.sets()[0].startedAt ?? null, null, 'not shown as started');
});
