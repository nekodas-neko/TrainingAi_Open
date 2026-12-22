// #4340: a minute's sync with nothing to upload publishes nothing and writes nothing, and a queued
// change still uploads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory() {
  const values = new Map<string, string>();
  const writes = { count: 0 };
  return {
    values,
    writes,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      writes.count++;
      values.set(key, value);
    },
    remove: async (key: string) => void values.delete(key),
  };
}
function connection(calls: string[]) {
  const answer = async (path: string) => {
    calls.push(path);
    return { processed: 1, errors: [] };
  };
  return {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      calls.push(path);
      return {};
    },
    post: answer,
    patch: answer,
  } as unknown as AccountConnection;
}
type Idle = {
  subscribe: (listener: () => void) => () => void;
  sync: () => Promise<void>;
  initialize: () => Promise<void>;
};
async function assertQuiet(store: Idle, storage: ReturnType<typeof memory>, calls: string[]) {
  await store.initialize();
  await store.sync();
  let notified = 0;
  store.subscribe(() => notified++);
  const written = storage.writes.count;
  const called = calls.length;
  await store.sync();
  await store.sync();
  assert.equal(notified, 0, 'no subscriber is notified');
  assert.equal(storage.writes.count, written, 'nothing is written');
  assert.equal(calls.length, called, 'nothing is requested');
}

test('nutrition: an empty-queue sync is silent', async () => {
  const storage = memory();
  const calls: string[] = [];
  await assertQuiet(new NutritionStore(storage, connection(calls), () => id(1)), storage, calls);
});
test('history outbox: an empty-queue sync is silent', async () => {
  const storage = memory();
  const calls: string[] = [];
  await assertQuiet(
    new HistoryOutbox(storage, connection(calls), () => id(1), () => {}),
    storage,
    calls,
  );
});
test('home: an empty-queue sync is silent', async () => {
  const storage = memory();
  const calls: string[] = [];
  await assertQuiet(new HomeStore(storage, connection(calls), () => id(1)), storage, calls);
});
test('health: an empty-queue sync is silent', async () => {
  const storage = memory();
  const calls: string[] = [];
  await assertQuiet(new HealthStore(storage, connection(calls), () => id(1)), storage, calls);
});

test('history outbox: a queued change still uploads', async () => {
  const storage = memory();
  const calls: string[] = [];
  const outbox = new HistoryOutbox(storage, connection(calls), () => id(2), () => {});
  await outbox.initialize();
  await outbox.enqueue('exercise_log_delete', '2026-10-18', { exerciseLogId: id(9) });
  await outbox.sync();
  assert.ok(calls.includes('/api/sync/push'));
  assert.equal(outbox.getSnapshot().operations.length, 0);
});

// A connection that refuses everything, so a sync that runs shows up as a recorded call.
function refusing(calls: string[]) {
  const fail = async (path: string) => {
    calls.push(path);
    throw new Error('offline');
  };
  return {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: fail,
    post: fail,
    patch: fail,
  } as unknown as AccountConnection;
}
test('home: a queued change still syncs', async () => {
  const calls: string[] = [];
  const store = new HomeStore(memory(), refusing(calls), () => id(3));
  await store.initialize();
  await store.savePreferences({ scoreRingStyle: 'ring' } as never);
  await store.sync();
  assert.ok(calls.includes('/api/user/preferences'));
});
test('health: a queued change still syncs', async () => {
  const calls: string[] = [];
  const store = new HealthStore(memory(), refusing(calls), () => id(4));
  await store.initialize();
  await store.addWater(250, '2026-10-18');
  await store.sync();
  assert.ok(calls.some((path) => path.includes('/api/sync/push')));
});
test('nutrition: a queued change still syncs', async () => {
  const calls: string[] = [];
  const store = new NutritionStore(memory(), refusing(calls), () => id(5));
  await store.initialize();
  await store.logSupplement({ id: id(8), loggedToday: false, defaultAmount: 1 } as never, '2026-10-18');
  await store.sync();
  assert.ok(calls.length > 0);
});
