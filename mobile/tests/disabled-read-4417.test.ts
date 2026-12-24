// A second reader that only peeks at a view (its read not enabled) must not take the view out of
// pull-to-refresh, resume and the retry pass while another reader has it on screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const spec = { path: '/api/zone-minutes', query: { from: '2026-01-09', to: '2026-01-15' }, schema: z.object({ n: z.number() }) };

async function pulled(t: { after(fn: () => void): void }, order: ('real' | 'peek')[]) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  const resources = new WorkoutResources(storage, {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({ n: ++reads }),
    post: async () => ({}),
  });
  resources.watch(spec);
  // What the hook does for a reader whose read is enabled.
  resources.claim(spec);
  for (const kind of order) await resources.load(spec, false, kind === 'peek');
  assert.equal(reads, 1);
  await resources.refreshScreen(() => true);
  return reads;
}

for (const order of [['real', 'peek'], ['peek', 'real']] as const)
  test(`a pull reads the view again: ${order.join(' then ')}`, async (t) => {
    assert.equal(await pulled(t, [...order]), 2);
  });

test('once the reader that wanted it is gone, a peek leaves the view alone again', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  const resources = new WorkoutResources(storage, {
    origin: 'https://example.com', userId: 'one', timezone: null,
    get: async () => ({ n: ++reads }), post: async () => ({}),
  });
  resources.watch(spec);
  const release = resources.claim(spec);
  await resources.load(spec);
  release();
  await resources.load(spec, false, true);
  await resources.refreshScreen(() => true);
  assert.equal(reads, 1);
});

test('a view only ever peeked at is still left alone by a pull', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  const resources = new WorkoutResources(storage, {
    origin: 'https://example.com', userId: 'one', timezone: null,
    get: async () => ({ n: ++reads }), post: async () => ({}),
  });
  resources.watch(spec);
  await resources.load(spec, false, true);
  await resources.refreshScreen(() => true);
  assert.equal(reads, 0);
});
