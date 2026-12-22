// #4356 follow-up: the draft hook trusts WorkoutResources.draftClearCount to say a draft was cleared
// after a value was typed. The hook's own tests stub the counter, so this one runs the real
// clearDraft: it must bump the count for its key, and only that key.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const draftShape = z.object({ n: z.number() });

test('clearDraft bumps the clear count for its own key and removes the saved draft', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({}),
    post: async () => ({}),
  };
  const resources = new WorkoutResources(
    storage.account(connection.origin, connection.userId),
    connection,
    () => 1_000,
  );
  assert.equal(resources.draftClearCount('a'), 0, 'nothing cleared yet');
  await resources.saveDraft('a', { n: 1 });
  await resources.saveDraft('b', { n: 2 });
  await resources.clearDraft('a');
  assert.equal(resources.draftClearCount('a'), 1);
  assert.equal(resources.draftClearCount('b'), 0, 'another key is untouched');
  assert.equal(await resources.draft('a', draftShape), null, 'the draft is gone');
  assert.deepEqual(await resources.draft('b', draftShape), { n: 2 });
  await resources.clearDraft('a');
  assert.equal(resources.draftClearCount('a'), 2, 'every clear counts');
});
