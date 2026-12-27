import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivityStore, deadLettered } from '../src/features/activities/data/ActivityStore.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

// #5265. An edit the server took, changed again by another phone before this one read the day back.
const id = '10000000-0000-4000-8000-000000000001';
const held = {
  id,
  date: '2030-01-07',
  activityType: 'walk',
  title: 'Made-up walk',
  startTime: '07:15:00',
  durationMin: 23,
};
const mine = { ...held, startTime: '07:15', title: 'My title' };

function fixture() {
  let row: Record<string, unknown> = { ...held };
  let reads = true;
  let removed = false;
  let overtake: (() => void) | null = null;
  // False: the push is answered and the read still shows what was there before (a stale read).
  let writes = true;
  const sent: unknown[] = [];
  const connection: AccountConnection = {
    origin: 'https://made-up.test',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => {
      if (!reads) throw new Error('offline');
      return { date: held.date, activityLogs: removed ? [] : [{ ...row }] };
    },
    post: async (_, body) => {
      const [change] = (body as { mutations: { payload: Record<string, unknown> }[] }).mutations;
      sent.push(change.payload);
      if (writes) row = { ...change.payload };
      overtake?.();
      overtake = null;
      return { processed: 1, errors: [] };
    },
  };
  const values = new Map<string, string>();
  let clock = Date.parse('2030-01-07T08:00:00+10:00');
  const store = new ActivityStore(
    {
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => void values.set(key, value),
      remove: async (key) => void values.delete(key),
    },
    connection,
    () => id,
    () => {},
    () => clock,
  );
  return {
    store,
    sent,
    title: () => row.title,
    overtake: (change: () => void) => (overtake = change),
    changedElsewhere: () => (row = { ...row, title: 'Their title' }),
    deletedElsewhere: () => (removed = true),
    stale: () => (writes = false),
    reads: (on: boolean) => (reads = on),
    edit: async () => {
      await store.initialize();
      await store.saveRecord(mine, held);
    },
    settle: async () => {
      for (let n = 0; n < 7; n++) {
        clock += 24 * 60 * 60 * 1000;
        await store.sync();
      }
    },
  };
}

test('an edit overtaken before its read-back is settled and not sent again (#5265)', async () => {
  const f = fixture();
  f.overtake(f.changedElsewhere);
  await f.edit();
  await f.settle();
  assert.equal(f.sent.length, 1);
  assert.equal(f.title(), 'Their title');
  assert.deepEqual(f.store.getSnapshot().rows.filter((row) => deadLettered(row)), []);
  assert.equal(f.store.getSnapshot().rows.length, 0);
});
test('an edit the read-back still shows as before is not settled (#5265)', async () => {
  const f = fixture();
  f.stale();
  await f.edit();
  await f.settle();
  assert.equal(f.store.getSnapshot().rows.filter((row) => deadLettered(row)).length, 1);
});
test('an edit whose read-back failed is not settled (#5265)', async () => {
  const f = fixture();
  f.reads(false);
  await f.edit();
  await f.settle();
  assert.equal(f.store.getSnapshot().rows[0].pending, true);
});
test('an edit of an activity deleted before its read-back is settled (#5265)', async () => {
  const f = fixture();
  f.overtake(f.deletedElsewhere);
  await f.edit();
  await f.settle();
  assert.equal(f.sent.length, 1);
  assert.equal(f.store.getSnapshot().rows.length, 0);
});
