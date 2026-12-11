// #4581: when the server cannot read what it needs to store a set or a finish, it refuses that write with a
// per-item answer marked `retryable`. Through the real journal store (SQLite fixture, fake server): the set
// stays on the phone, no attempt is counted (so more refusals than MAX_MUTATION_ATTEMPTS still set nothing
// aside), the finish behind it waits, every send carries the same row ids, and the write lands once when the
// server answers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId, exerciseId } from './logging-fixture.ts';

const heldAnswer = JSON.parse(readFileSync(new URL('./fixtures/lost-read-push-answer-4581.json', import.meta.url), 'utf8')) as { processed: number; errors: { id: string; domain: string; date: string; error: string; retryable: boolean }[] };

type Mutation = { id: string; domain: string; date: string; payload: { exerciseLogId?: string } };

test('a retryable refusal holds the set and its finish on the phone however often it comes, then both land once', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const scope = storage.account(f.connection.origin, f.connection.userId);
  let now = Date.now();
  const store = new WorkoutJournalStore(scope, f.connection, f.uuid, () => now);
  await store.initialize();
  await store.sync();

  assert.equal(heldAnswer.errors[0].retryable, true, 'the captured server answer marks the hold');
  let refusing = true;
  const sent: Mutation[] = [];
  f.connection.post = async (_path, body) => {
    const mutation = (body as { mutations: Mutation[] }).mutations[0];
    sent.push(mutation);
    // The refusal is the server's real answer for a held set, captured by a root test that fails if the server
    // stops sending it (lib/data/postgres/__tests__/lost-read-cause-4581.test.ts); only the ids are the test's.
    return refusing
      ? { ...heldAnswer, errors: heldAnswer.errors.map((e) => ({ ...e, id: mutation.id, domain: mutation.domain, date: mutation.date })) }
      : { processed: 1, errors: [] };
  };

  const id = (await store.start(f.session, programId))!;
  const set = store.getSnapshot().data.workouts[0].exercises[0].sets[0];
  store.updateSet(id, exerciseId, set.id, 'weight', '60');
  await store.startSet(id, exerciseId, set.id);
  now += 30_000;
  await store.recordSet(id, exerciseId, set.id);
  assert.equal(await store.finish(id), true);

  for (let n = 0; n < MAX_MUTATION_ATTEMPTS + 2; n++) {
    await store.sync();
    const workout = store.getSnapshot().data.workouts[0];
    assert.equal(workout.pending.length, 2, 'the log and the finish are both still on the phone');
    assert.equal(workout.pending.some((item) => item.rejected), false, 'no attempt is counted');
    assert.equal(store.failed().length, 0, 'nothing is set aside');
  }
  assert.ok(sent.length >= MAX_MUTATION_ATTEMPTS + 2);
  assert.deepEqual([...new Set(sent.map((m) => m.domain))], ['workout_log'], 'the finish waits behind its log');
  assert.equal(new Set(sent.map((m) => m.id)).size, 1, 'every send is the same write');
  assert.equal(new Set(sent.map((m) => m.payload.exerciseLogId)).size, 1, 'with the same row ids');

  refusing = false;
  sent.length = 0;
  await store.sync();
  assert.deepEqual(sent.map((m) => m.domain), ['workout_log', 'complete_workout']);
  assert.equal(store.getSnapshot().data.workouts[0].pending.length, 0);
});
