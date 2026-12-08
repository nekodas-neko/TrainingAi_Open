// #4340: the workout journal is written only when it changed since the last good write, and a
// failed write leaves it marked so the next sync saves it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';

function setup() {
  const values = new Map<string, string>();
  const state = { writes: 0, failNext: false, failAt: 0, calls: 0 };
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (state.failAt && ++state.calls === state.failAt) {
        throw new Error('disk full');
      }
      if (state.failNext) {
        state.failNext = false;
        throw new Error('disk full');
      }
      state.writes++;
      values.set(key, value);
    },
    remove: async (key: string) => void values.delete(key),
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async () => ({ processed: 1, errors: [] }),
  } as unknown as AccountConnection;
  const store = new WorkoutJournalStore(storage, connection, () => crypto.randomUUID());
  // The edit and write paths are private; the tests drive them as the screens' actions do.
  const inner = store as unknown as {
    write: (update?: (data: unknown) => unknown) => Promise<void>;
    edit: (update: (data: unknown) => unknown) => Promise<boolean>;
  };
  return { store, state, inner };
}

test('an idle sync neither notifies nor writes', async () => {
  const { store, state } = setup();
  await store.initialize();
  await store.sync();
  let notified = 0;
  store.subscribe(() => notified++);
  const written = state.writes;
  await store.sync();
  await store.sync();
  assert.equal(notified, 0);
  assert.equal(state.writes, written);
});

test('a change is written once, and a sync after it writes nothing', async () => {
  const { store, state, inner } = setup();
  await store.initialize();
  await store.sync();
  await inner.write((data) => data);
  const written = state.writes;
  await store.sync();
  assert.equal(state.writes, written);
});

test('a failed write leaves the journal marked, and the next sync saves it', async () => {
  const { store, state, inner } = setup();
  await store.initialize();
  state.failNext = true;
  await assert.rejects(inner.write((data) => data));
  assert.equal(store.getSnapshot().saveStatus, 'error');
  const written = state.writes;
  await store.sync();
  assert.equal(state.writes, written + 1);
  assert.equal(store.getSnapshot().saveStatus, 'saved');
  await store.sync();
  assert.equal(state.writes, written + 1);
});

test('an edit whose write failed is saved by the next sync', async () => {
  const { store, state, inner } = setup();
  await store.initialize();
  state.failNext = true;
  assert.equal(await inner.edit((data) => data), false);
  const written = state.writes;
  await store.sync();
  assert.equal(state.writes, written + 1);
});

test('two overlapping writes where the second fails leave the next sync to retry it', async () => {
  const { store, state, inner } = setup();
  await store.initialize();
  await store.sync();
  state.calls = 0;
  state.failAt = 2; // the second set from here on fails
  const first = inner.write((data) => data);
  const second = inner.write((data) => data);
  await first;
  await assert.rejects(second);
  assert.equal(store.getSnapshot().saveStatus, 'error');
  state.failAt = 0;
  const written = state.writes;
  await store.sync();
  assert.equal(state.writes, written + 1, 'one write retries the unsaved change');
  assert.equal(store.getSnapshot().saveStatus, 'saved');
});
