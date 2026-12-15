// #4745 item 2: a workout the person discarded (then pruned) or deleted is remembered by id, so a
// kept copy restored later does not bring it back.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const clockStart = Date.parse('2026-10-10T12:00:00Z');
const DAY = 86_400_000;
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
    keys: async (prefix: string) => [...values.keys()].filter((name) => name.startsWith(prefix)).sort(),
  };
}

async function started() {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const { loggingFixture, programId } = await import('./logging-fixture.ts');
  const f = loggingFixture();
  const storage = memory();
  let now = clockStart;
  const open = () => new WorkoutJournalStore(storage, f.connection, f.uuid, () => now);
  const store = open();
  await store.initialize();
  const workoutId = (await store.start(f.session, programId))!;
  const keptCopy = storage.values.get('workout-journal.v1')!;
  return { f, storage, store, open, workoutId, keptCopy, setNow: (t: number) => (now = t) };
}

test('a discarded workout that is pruned is remembered, and a kept copy of it does not come back', async () => {
  const s = await started();
  await s.store.discard(s.workoutId);
  s.setNow(clockStart + 2 * DAY);
  const reopened = s.open();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().data.workouts.length, 0, 'pruned after its day');
  assert.deepEqual(reopened.getSnapshot().data.removed.map((entry) => entry.id), [s.workoutId]);
  s.storage.values.set('workout-journal.v1:unreadable:5', s.keptCopy);
  const third = s.open();
  await third.initialize();
  assert.equal(third.getSnapshot().data.workouts.length, 0, 'the discarded workout stays gone');
  assert.equal(s.storage.values.has('workout-journal.v1:unreadable:5'), false, 'the copy is still consumed');
});

test('an entry older than 60 days is dropped when the journal is opened', async () => {
  const { openJournal, emptyJournal } = await import('../src/features/workouts/logging/workout.ts');
  const identity = { origin: 'https://example.com', userId: 'one' };
  const saved = {
    ...emptyJournal(identity),
    removed: [
      { id: 'old', at: clockStart - 61 * DAY },
      { id: 'recent', at: clockStart - 59 * DAY },
    ],
  };
  const { journal, rewrite } = openJournal(JSON.stringify(saved), identity, clockStart);
  assert.deepEqual(journal.removed.map((entry) => entry.id), ['recent']);
  assert.equal(rewrite, true);
});

test('a journal saved without a removed list opens, and saves with an empty one', async () => {
  const { openJournal, emptyJournal } = await import('../src/features/workouts/logging/workout.ts');
  const identity = { origin: 'https://example.com', userId: 'one' };
  const { removed: _removed, ...older } = emptyJournal(identity);
  const { journal, rewrite } = openJournal(JSON.stringify(older), identity, clockStart);
  assert.deepEqual(journal.removed, []);
  assert.equal(rewrite, false, 'nothing to rewrite for an older journal');
});

test('a workout deleted from history is remembered, and a kept copy of it does not come back', async () => {
  const { exerciseId } = await import('./logging-fixture.ts');
  const s = await started();
  const read = () => s.store.getSnapshot().data.workouts[0];
  await s.store.beginExercises(s.workoutId);
  for (const set of read().exercises[0].sets) {
    await s.store.startSet(s.workoutId, exerciseId, set.id);
    await s.store.recordSet(s.workoutId, exerciseId, set.id);
  }
  await s.store.finish(s.workoutId);
  await s.store.sync();
  assert.equal(read().status, 'completed');
  assert.equal(read().pending.length, 0);
  await s.store.removeCompleted(s.workoutId);
  assert.equal(s.store.getSnapshot().data.workouts.length, 0);
  assert.deepEqual(s.store.getSnapshot().data.removed.map((entry) => entry.id), [s.workoutId]);
  s.storage.values.set('workout-journal.v1:unreadable:5', s.keptCopy);
  const reopened = s.open();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().data.workouts.length, 0);
});
