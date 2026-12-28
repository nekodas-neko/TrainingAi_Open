// #5256: another device deleted an activity this phone then edits. The server writes nothing and
// says so; the phone drops its queued edits, takes the activity off the day and says so once.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { deleteActivity, discardHistoryChange } from '../src/features/activities/data/activity-delete.ts';
import { defaultWalk } from '../src/features/activities/data/guidance.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

const id = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const NOTICE = 'An activity you changed had been deleted, so the change was not saved.';
const record = (rowId: string, title: string, startTime = '07:00') => ({
  id: rowId, date: '2030-01-07', activityType: 'walk', title, startTime, durationMin: 30,
});

/** The server's push rules for an activity: a deleted one takes no write. */
function fixture(server: { says: boolean } = { says: true }) {
  const rows = new Map<string, any>();
  const deleted = new Set<string>();
  const sent: any[] = [];
  const lose = { answer: 0 };
  let beforeAnswer: (() => void) | null = null;
  const filedAs = new Map<string, string>();
  const connection: AccountConnection = {
    origin: 'https://made-up.test',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (_, query) => ({
      date: query!.date,
      activityLogs: [...rows.values()].filter((row) => !deleted.has(row.id)),
    }),
    post: async (_, body) => {
      const [change] = (body as any).mutations;
      sent.push(change.payload);
      const gone = deleted.has(change.payload.id);
      const rowId = filedAs.get(change.payload.id);
      if (!gone) rows.set(rowId ?? change.payload.id, { ...change.payload, id: rowId ?? change.payload.id });
      if (lose.answer-- > 0) throw new Error('Offline');
      beforeAnswer?.();
      return {
        processed: 1,
        errors: [],
        ...(rowId ? { filed: [{ id: change.id, rowId }] } : {}),
        ...(gone && server.says ? { warnings: [{ id: change.id, warning: 'skipped: the activity was deleted' }] } : {}),
      };
    },
  };
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  let clock = Date.parse('2030-01-07T08:00:00+10:00');
  let invalidated = 0;
  const create = () => new ActivityStore(storage, connection, () => id, () => void invalidated++, () => clock);
  return {
    create, rows, deleted, sent, lose,
    later: () => { clock += 24 * 60 * 60 * 1000; },
    filesAs: (from: string, to: string) => void filedAs.set(from, to),
    onAnswer: (run: () => void) => { beforeAnswer = run; },
    invalidated: () => invalidated,
    stored: () => JSON.parse(values.get('activities.v1')!),
  };
}

const settle = async (store: ActivityStore) => {
  await store.sync();
  await store.sync();
};
const opened = async (f: ReturnType<typeof fixture>) => {
  const store = f.create();
  await store.initialize();
  return store;
};
/** An activity this phone saved and uploaded, then deleted on another device. */
async function deletedElsewhere(f: ReturnType<typeof fixture>) {
  const store = await opened(f);
  await store.saveRecord(record(id, 'Walk'));
  await settle(store);
  f.deleted.add(id);
  return store;
}

test('an edit of a deleted activity is dropped, with one notice and a fresh read', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  const before = f.invalidated();
  await store.saveRecord(record(id, 'Edited'));
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows, []);
  assert.deepEqual(store.getSnapshot().setAside, [NOTICE]);
  assert.equal(store.getSnapshot().error, null);
  assert.ok(f.invalidated() > before + 1);
  assert.equal(f.sent.length, 2);
});

test('the rows behind it still upload, and a second edit of it is not sent', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  await store.saveRecord(record(id, 'One'));
  await store.saveRecord(record(id, 'Two'));
  await store.saveRecord(record(other, 'Other', '12:00'));
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows.map((r) => [r.payload.id, r.pending]), [[other, false]]);
  assert.deepEqual(store.getSnapshot().setAside, [NOTICE]);
});

test('the answer to the first upload is lost and the activity deleted: the retry drops it', async () => {
  const f = fixture();
  const store = await opened(f);
  f.lose.answer = Infinity;
  await store.saveRecord(record(id, 'Walk'));
  await settle(store);
  f.lose.answer = 0;
  f.deleted.add(id);
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows, []);
  assert.deepEqual(store.getSnapshot().setAside, [NOTICE]);
});

test('the answer to the skip is lost: the repeat is skipped again and settles', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  f.lose.answer = 1;
  await store.saveRecord(record(id, 'Edited'));
  await settle(store);
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows, []);
  assert.deepEqual(store.getSnapshot().setAside, [NOTICE]);
});

test('nothing is said when this phone is deleting the activity', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  await store.noteDeleting(id);
  await store.saveRecord(record(id, 'Edited'));
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows, []);
  assert.deepEqual(store.getSnapshot().setAside, []);
  // Kept over a restart: the delete can upload long after it was asked for.
  assert.deepEqual(f.stored().removedHere, [id]);
});

// The entry an older build or server left: set aside as "Readback not confirmed".
test('an entry already in Sync health clears on Retry', async () => {
  const server = { says: false };
  const f = fixture(server);
  const store = await deletedElsewhere(f);
  await store.saveRecord(record(id, 'Edited'));
  for (let attempt = 0; attempt < 5; attempt++) {
    await settle(store);
    f.later();
  }
  assert.equal(store.getSnapshot().rows[0].rejected!.attempts, 5);
  server.says = true;
  await store.retryRejected('rows', id);
  await settle(store);
  assert.deepEqual(store.getSnapshot().rows, []);
  assert.deepEqual(store.getSnapshot().setAside, [NOTICE]);
});

test('an answer that lands after an account switch changes nothing', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  f.onAnswer(() => store.cancel());
  await store.saveRecord(record(id, 'Edited'));
  await settle(store);
  assert.deepEqual(f.stored().rows.map((r: any) => [r.payload.title, r.pending]), [['Edited', true]]);
  assert.deepEqual(f.stored().setAside, []);
});

const beat = (sec: number) => ({ timestamp: `2030-01-07T08:00:0${sec}+10:00`, bpm: 100 });

test('a finished walk deleted elsewhere is not queued again when more heart rate arrives', async () => {
  const f = fixture();
  const store = await opened(f);
  await store.start(
    { id: 'walk', label: 'Walk', icon: 'walk', isDistanceBased: true },
    { kind: 'walk', config: { ...defaultWalk, sets: 1 }, saved: false },
  );
  await store.begin();
  f.later();
  await store.finish();
  await store.saveWalk('Australia/Brisbane');
  await settle(store);
  f.deleted.add(id);
  await store.saveWalk('Australia/Brisbane', { readings: [beat(0)] } as never);
  await settle(store);
  const sent = f.sent.length;
  await store.saveWalk('Australia/Brisbane', { readings: [beat(0), beat(1)] } as never);
  await settle(store);
  assert.equal(f.sent.length, sent);
  assert.deepEqual(store.getSnapshot().rows, []);
});

// #5268 review. The server gives a deleted row's id to a new activity at the same date and time.
test('a row filed under the id of a deleted one is told about when it is deleted in turn', async () => {
  const f = fixture();
  const store = await deletedElsewhere(f);
  await store.saveRecord(record(id, 'Edited'));
  await settle(store);
  await store.noteDeleting(id);
  await store.acknowledgeSetAside();
  // A new activity of this phone's, which the server files under the old id.
  f.deleted.delete(id);
  f.filesAs(other, id);
  await store.saveRecord(record(other, 'Evening walk'));
  await settle(store);
  assert.deepEqual(f.stored().gone, []);
  assert.deepEqual(f.stored().removedHere, []);
});
test('a delete that could not be saved is not remembered', async () => {
  const f = fixture();
  const store = await opened(f);
  await assert.rejects(
    deleteActivity(store, { enqueue: async () => { throw new Error('disk full'); } }, '2030-01-07', id),
  );
  assert.deepEqual(f.stored().removedHere, []);
});
test('a discarded delete is not remembered', async () => {
  const f = fixture();
  const store = await opened(f);
  const history = {
    getSnapshot: () => ({
      operations: [{ id: 'change', domain: 'activity_logs', payload: { id, deleted: true } }],
    }),
    discardRejected: async () => {},
  };
  await deleteActivity(store, { enqueue: async () => {} }, '2030-01-07', id);
  assert.deepEqual(f.stored().removedHere, [id]);
  await discardHistoryChange(history as any, store, 'change');
  assert.deepEqual(f.stored().removedHere, []);
});

// #5268 leftovers.
const discardable = {
  getSnapshot: () => ({
    operations: [{ id: 'change', domain: 'activity_logs', payload: { id, deleted: true } }],
  }),
  discardRejected: async () => {},
};
test('a discard still succeeds when the activity store cannot open', async () => {
  await discardHistoryChange(discardable as any, {
    noteDeleting: async () => {},
    forgetDeleting: async () => { throw new Error('Could not open saved activities.'); },
  }, 'change');
});
test('heart rate that arrives while a delete waits is uploaded if the delete is discarded', async () => {
  const f = fixture();
  const store = await opened(f);
  await store.start(
    { id: 'walk', label: 'Walk', icon: 'walk', isDistanceBased: true },
    { kind: 'walk', config: { ...defaultWalk, sets: 1 }, saved: false },
  );
  await store.begin();
  f.later();
  await store.finish();
  await store.saveWalk('Australia/Brisbane');
  await settle(store);
  await store.noteDeleting(id);
  await store.saveWalk('Australia/Brisbane', { avgHr: 100, readings: [beat(0)] } as never);
  await store.discard();
  await settle(store);
  assert.equal(f.sent.length, 1, 'nothing goes up behind the waiting delete');
  await discardHistoryChange(discardable as any, store, 'change');
  await settle(store);
  assert.equal(f.sent.length, 2);
  assert.ok(f.sent[1].avgHr, 'the heart rate is in it');
});
