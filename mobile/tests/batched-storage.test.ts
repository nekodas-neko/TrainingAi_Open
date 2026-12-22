import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BatchedStorage } from '../src/core/storage/BatchedStorage.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';

async function open(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).device();
  const log: string[] = [];
  const inner = {
    get: async (key: string) => (log.push(`get ${key}`), storage.get(key)),
    getMany: async (keys: string[]) => (log.push(`getMany ${keys.length}`), storage.getMany!(keys)),
    set: async (key: string, value: string) => (log.push(`set ${key}`), storage.set(key, value)),
    setMany: async (entries: [string, string | null][]) => (
      log.push(`setMany ${entries.length}`), storage.setMany!(entries)
    ),
    remove: async (key: string) => (log.push(`remove ${key}`), storage.remove(key)),
    keys: async (prefix: string) => (log.push(`keys ${prefix}`), storage.keys!(prefix)),
  };
  return { batched: new BatchedStorage(inner), storage, log };
}

test('a read right after a write sees it, with the write sent first', async (t) => {
  const { batched, log } = await open(t);
  const written = batched.set('a', '1');
  assert.equal(await batched.get('a'), '1');
  await written;
  assert.deepEqual(log, ['set a', 'get a']);
});

test('a write after a read in the same tick does not change what that read sees', async (t) => {
  const { batched, storage } = await open(t);
  await storage.set('a', 'old');
  const read = batched.get('a');
  const written = batched.set('a', 'new');
  assert.equal(await read, 'old');
  await written;
  assert.equal(await storage.get('a'), 'new');
});

test('writes in one window go out as one setMany; the last value for a key wins', async (t) => {
  const { batched, storage, log } = await open(t);
  await Promise.all([batched.set('a', '1'), batched.set('b', '2'), batched.set('a', '3')]);
  assert.deepEqual(log, ['setMany 2']);
  assert.equal(await storage.get('a'), '3');
  assert.equal(await storage.get('b'), '2');
});

test('reads in one tick go out as one getMany, and a missing key reads null', async (t) => {
  const { batched, storage, log } = await open(t);
  await storage.set('a', '1');
  log.length = 0;
  assert.deepEqual(await Promise.all([batched.get('a'), batched.get('b'), batched.get('a')]), [
    '1',
    null,
    '1',
  ]);
  assert.deepEqual(log, ['getMany 2']);
});

test('flush writes what is waiting at once, without waiting for the window', async (t) => {
  const { batched, storage } = await open(t);
  const written = batched.set('a', '1');
  batched.flush();
  assert.equal(await storage.get('a'), '1');
  await written;
});

test('a failed batch rejects every write in it', async (t) => {
  const { storage } = await open(t);
  const failing = new BatchedStorage({
    ...storage,
    setMany: async () => {
      throw new Error('disk full');
    },
  });
  const results = await Promise.allSettled([failing.set('a', '1'), failing.set('b', '2')]);
  assert.deepEqual(
    results.map((result) => result.status),
    ['rejected', 'rejected'],
  );
});

test('storage without batched calls passes straight through', async (t) => {
  const { storage } = await open(t);
  const plain = new BatchedStorage({
    get: storage.get,
    set: storage.set,
    remove: storage.remove,
  });
  await plain.set('a', '1');
  assert.equal(await plain.get('a'), '1');
});
