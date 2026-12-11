// #4356 follow-up: a sync called while a write is still in flight waits for it, so the change that
// write queues has been uploaded when the sync resolves. With nothing queued and no write in flight
// a sync still notifies nobody.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';

const id = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const date = '2026-03-02';
// Storage whose writes take a while once `slow` is set.
function memory() {
  const values = new Map<string, string>();
  const state = { slow: false };
  return {
    state,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (state.slow) await new Promise((resolve) => setTimeout(resolve, 25));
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
const food = {
  id: id(7),
  name: 'Test oats',
  source: 'manual',
  servingSizeG: 100,
  calories: 100,
  proteinG: 1,
  carbsG: 1,
  fatG: 1,
};
type Sut = {
  initialize: () => Promise<void>;
  sync: () => Promise<void>;
  subscribe: (listener: () => void) => () => void;
};
type Case = [
  string,
  (storage: ReturnType<typeof memory>, calls: string[]) => Sut,
  (s: never) => Promise<unknown>,
];
const cases: Case[] = [
  [
    'nutrition',
    (storage, calls) => new NutritionStore(storage, connection(calls), () => id(1)),
    (s: NutritionStore) => s.enqueue([{ domain: 'food_items', date, payload: food }]),
  ],
  [
    'health',
    (storage, calls) => new HealthStore(storage, connection(calls), () => id(2)),
    (s: HealthStore) => s.logMetric('weightKg', 81, date),
  ],
  [
    'history outbox',
    (storage, calls) => new HistoryOutbox(storage, connection(calls), () => id(3), () => {}),
    (s: HistoryOutbox) => s.enqueue('exercise_log_delete', date, { exerciseLogId: id(9) }),
  ],
  [
    'home',
    (storage, calls) => new HomeStore(storage, connection(calls), () => id(4)),
    (s: HomeStore) => s.savePreferences({ scoreRingStyle: 'ring' } as never),
  ],
];

for (const [name, make, enqueue] of cases) {
  test(`${name}: a sync called mid-write resolves after the change has uploaded`, async () => {
    const storage = memory();
    const calls: string[] = [];
    const store = make(storage, calls);
    await store.initialize();
    await store.sync();
    calls.length = 0;
    storage.state.slow = true;
    const writing = enqueue(store as never);
    await store.sync();
    assert.ok(calls.length > 0, 'the queued change went up before sync resolved');
    await writing;
  });
  test(`${name}: with nothing queued and no write in flight a sync notifies nobody`, async () => {
    const storage = memory();
    const calls: string[] = [];
    const store = make(storage, calls);
    await store.initialize();
    await store.sync();
    storage.state.slow = true; // slow storage alone is not a write in flight
    let notified = 0;
    store.subscribe(() => notified++);
    const requested = calls.length;
    await store.sync();
    await store.sync();
    assert.equal(notified, 0);
    assert.equal(calls.length, requested);
  });
}
