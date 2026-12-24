// #5060: the server files an activity under a row it already has, the phone misses the answer, and a
// later save of that activity must still reach the same row. The stub server follows the push rules.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sameActivity } from '@trainingai/shared/validation/activity-log';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

const mine = '10000000-0000-4000-8000-000000000001';
const theirs = '10000000-0000-4000-8000-000000000002';
const record = (id: string, title: string) => ({
  id, date: '2030-01-07', activityType: 'walk', title, startTime: '07:00', durationMin: 30,
});

function fixture() {
  // A row already at that minute, imported from elsewhere.
  const rows = new Map<string, any>([[theirs, { ...record(theirs, 'Imported'), imported: true }]]);
  const sent: any[] = [];
  const lose = { answer: 0, readBack: 0, request: 0 };
  const connection: AccountConnection = {
    origin: 'https://made-up.test',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (_, query) => {
      if (lose.readBack-- > 0) throw new Error('Offline');
      return { date: query!.date, activityLogs: [...rows.values()] };
    },
    post: async (_, body) => {
      if (lose.request-- > 0) throw new Error('Offline');
      const [change] = (body as any).mutations;
      const payload = change.payload;
      sent.push(payload);
      let row = rows.get(payload.id);
      if (!row) {
        const there = [...rows.values()].find((r) => r.startTime === payload.startTime);
        if (there && !there.imported && !sameActivity(payload, there)) {
          return { processed: 0, errors: [{ id: change.id, domain: change.domain, date: change.date, error: 'Another activity is already logged' }] };
        }
        row = there;
      }
      const rowId = row?.id ?? payload.id;
      rows.set(rowId, { ...payload, id: rowId });
      if (lose.answer-- > 0) throw new Error('Offline');
      return { processed: 1, errors: [], ...(rowId === payload.id ? {} : { filed: [{ id: change.id, rowId }] }) };
    },
  };
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const create = () => new ActivityStore(storage, connection, () => mine, () => {}, () => Date.parse('2030-01-07T08:00:00+10:00'));
  return { create, rows, sent, lose };
}

const settle = async (store: ActivityStore) => {
  // The save starts its own upload; wait for it, then give the queue one more go.
  await store.sync();
  await store.sync();
};
const oneRow = (f: ReturnType<typeof fixture>, store: ActivityStore, title: string) => {
  assert.deepEqual([...f.rows.values()].map((r) => [r.id, r.title]), [[theirs, title]]);
  assert.deepEqual(store.getSnapshot().rows.map((r) => [r.payload.id, r.payload.title, r.pending, r.rejected]),
    [[theirs, title, false, undefined]]);
};

test('the answer is lost, the upload is retried, then edited: one row with the edit', async () => {
  const f = fixture();
  const store = f.create();
  await store.initialize();
  f.lose.answer = 1;
  await store.saveRecord(record(mine, 'Walk'));
  await settle(store);
  oneRow(f, store, 'Walk');
  await store.saveRecord(record(theirs, 'Edited'));
  await settle(store);
  oneRow(f, store, 'Edited');
});

test('the id is taken from the answer even when the read-back fails', async () => {
  const f = fixture();
  const store = f.create();
  await store.initialize();
  f.lose.readBack = 1;
  await store.saveRecord(record(mine, 'Walk'));
  await store.sync();
  assert.equal(store.getSnapshot().rows[0].payload.id, theirs);
  await store.saveRecord(record(theirs, 'Edited'));
  await settle(store);
  oneRow(f, store, 'Edited');
});

test('edited before the retry, after a restart: the unanswered save goes first', async () => {
  const f = fixture();
  let store = f.create();
  await store.initialize();
  f.lose.answer = 1;
  await store.saveRecord(record(mine, 'Walk'));
  await store.sync();
  store = f.create();
  f.lose.request = 1;
  await store.initialize();
  await store.sync();
  await store.saveRecord(record(mine, 'Edited'));
  await settle(store);
  oneRow(f, store, 'Edited');
});

test('a save that never reached the server, then edited, still lands once', async () => {
  const f = fixture();
  f.rows.clear();
  const store = f.create();
  await store.initialize();
  f.lose.request = 1;
  await store.saveRecord(record(mine, 'Walk'));
  await store.sync();
  await store.saveRecord(record(mine, 'Edited'));
  await settle(store);
  assert.deepEqual([...f.rows.values()].map((r) => [r.id, r.title]), [[mine, 'Edited']]);
  assert.equal(store.getSnapshot().rows[0].pending, false);
});

test('a mistake saved with no connection is never sent, so it cannot take over an import', async () => {
  const f = fixture();
  const store = f.create();
  await store.initialize();
  f.lose.request = 1;
  await store.saveRecord(record(mine, 'Mistake'));
  await store.sync();
  await store.saveRecord({ ...record(mine, 'Corrected'), startTime: '18:00' });
  await settle(store);
  assert.ok(f.sent.every((payload) => payload.title !== 'Mistake'));
  assert.deepEqual([...f.rows.values()].map((r) => r.title).sort(), ['Corrected', 'Imported']);
});

test('a different activity at that minute is still refused', async () => {
  const f = fixture();
  f.rows.set(theirs, record(theirs, 'Logged in the app'));
  const store = f.create();
  await store.initialize();
  await store.saveRecord(record(mine, 'Another'));
  await store.sync();
  assert.equal(store.getSnapshot().rows[0].payload.id, mine);
  assert.ok(store.getSnapshot().rows[0].rejected);
  assert.equal(f.rows.get(theirs).title, 'Logged in the app');
});
