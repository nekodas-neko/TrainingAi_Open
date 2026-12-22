// #4388: the same sequence of actions stores, uploads and queues exactly what it did before save
// timing changed. The digest below was recorded from `main` before the change.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

const GOLDEN = 'f56acd12d5d40f1a75cb6dbdee5dce6f419b118272401a183c3c758a33da7ed4';

test('a recorded sequence stores, uploads and queues the same bytes as before', async () => {
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const f = loggingFixture();
  let now = 1_800_000_000_000;
  const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => now);
  await store.initialize();
  await store.sync();
  const id = (await store.start(f.session, programId))!;
  const sets = () => store.getSnapshot().data.workouts[0].exercises[0].sets;
  const first = sets()[0].id;
  for (const weight of ['40', '45', '50', '52.5', '55', '57.5', '60']) {
    await store.updateSet(id, exerciseId, first, 'weight', weight);
  }
  await store.updateSet(id, exerciseId, first, 'reps', '8');
  await store.startSet(id, exerciseId, first);
  now += 30_000;
  assert.equal(await store.recordSet(id, exerciseId, first), true);
  now += 95_000;
  const second = sets()[1].id;
  await store.updateSet(id, exerciseId, second, 'weight', '62.5');
  await store.startSet(id, exerciseId, second);
  now += 25_000;
  await store.recordSet(id, exerciseId, second);
  await store.pause(id);
  now += 60_000;
  await store.resume(id);
  assert.equal(await store.finish(id), true);
  await store.sync();
  // #4745: the journal now saves an empty `removed` list. It is the only difference, so it is
  // checked and taken out, and the digest stays the one recorded from `main`.
  const saved = JSON.parse(values.get('workout-journal.v1')!);
  assert.deepEqual(saved.removed, []);
  delete saved.removed;
  const record = JSON.stringify({
    stored: JSON.stringify(saved),
    posts: f.requests,
  });
  const digest = createHash('sha256').update(record).digest('hex');
  if (process.env.RECORD_GOLDEN) {
    console.log(`GOLDEN ${digest} ${record.length}`);
    return;
  }
  assert.equal(digest, GOLDEN);
});
