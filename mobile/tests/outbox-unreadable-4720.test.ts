// #4720: one saved change that stops parsing no longer locks its outbox. It is set aside whole, the
// rest of the queue opens, uploads and takes new writes, and Sync health lists it with Discard only.
// Ordered queues wait out a refused change's back-off, and keep a later change behind an earlier one
// for the same record.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';
import { UNREADABLE_LABEL } from '../src/core/sync/unreadable.ts';

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
}
type Mutation = { id: string; domain: string; date: string; payload: Record<string, unknown> };
const origin = 'https://example.com';
const HOUR = 60 * 60_000;

const historyOp = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(n),
  domain: 'exercise_log_delete',
  date: '2026-10-18',
  payload: { exerciseLogId: id(900 + n), ...extra },
});

test('history: one unreadable saved change is set aside and the rest upload', async () => {
  const storage = memory();
  const bad = historyOp(2, { addedByNewerBuild: true });
  storage.values.set(
    'workout-history-outbox.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      operations: [historyOp(1), bad, historyOp(3)],
    }),
  );
  const posted: Mutation[] = [];
  const connection = {
    origin,
    userId: 'one',
    get: async () => ({}),
    post: async (_path: string, body: unknown) => {
      posted.push((body as { mutations: Mutation[] }).mutations[0]);
      return { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let seq = 10;
  const outbox = new HistoryOutbox(storage, connection, () => id(seq++), () => {});
  await outbox.initialize();
  assert.equal(outbox.getSnapshot().ready, true);
  await outbox.sync();
  assert.deepEqual(
    posted.map((m) => m.id),
    [id(1), id(3)],
    'the readable changes upload',
  );
  // New writes are accepted.
  await outbox.enqueue('exercise_log_delete', '2026-10-18', { exerciseLogId: id(950) });
  await outbox.sync();
  assert.equal(posted.length, 3);
  // The unreadable one is kept exactly as stored and listed with no Retry.
  const stored = JSON.parse(storage.values.get('workout-history-outbox.v1')!);
  assert.deepEqual(stored.unreadable.map((entry: { raw: unknown }) => entry.raw), [bad]);
  assert.deepEqual(stored.operations, []);
  const failed = outbox.failed();
  assert.equal(failed.length, 1);
  assert.equal(failed[0].label, UNREADABLE_LABEL);
  assert.equal(failed[0].unreadable, true);
  // It survives a restart, still set aside and never sent.
  const reopened = new HistoryOutbox(storage, connection, () => id(seq++), () => {});
  await reopened.initialize();
  await reopened.sync();
  assert.equal(reopened.failed().length, 1);
  assert.equal(posted.length, 3);
  await reopened.discardRejected(reopened.failed()[0].id, true);
  assert.equal(reopened.failed().length, 0);
  assert.equal(JSON.parse(storage.values.get('workout-history-outbox.v1')!).unreadable.length, 0);
});

test('history: a change that reads again under a later schema goes back in the queue', async () => {
  const storage = memory();
  const good = historyOp(1);
  storage.values.set(
    'workout-history-outbox.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      operations: [],
      unreadable: [{ id: good.id, list: 'operations', raw: good, error: 'x', at: 1 }],
    }),
  );
  const connection = { origin, userId: 'one', get: async () => ({}), post: async () => ({ processed: 1, errors: [] }) } as unknown as AccountConnection;
  const outbox = new HistoryOutbox(storage, connection, () => id(50), () => {});
  await outbox.initialize();
  await outbox.sync();
  assert.equal(outbox.failed().length, 0);
});

test('history: a refused change waits out its back-off; later changes to other records go first, its own wait', async () => {
  const storage = memory();
  const posted: Mutation[] = [];
  const refuse = new Set([id(901), id(902)]);
  const connection = {
    origin,
    userId: 'one',
    get: async () => ({}),
    post: async (_path: string, body: unknown) => {
      const mutation = (body as { mutations: Mutation[] }).mutations[0];
      posted.push(mutation);
      const target = mutation.payload.exerciseLogId as string;
      return refuse.has(target)
        ? { processed: 0, errors: [{ id: mutation.id, domain: mutation.domain, date: mutation.date, error: 'No matching exercise log' }] }
        : { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let clock = Date.parse('2026-10-18T02:00:00Z');
  let seq = 10;
  const outbox = new HistoryOutbox(storage, connection, () => id(seq++), () => {}, () => clock);
  await outbox.initialize();
  const edit = { weights: [60], reps: [8] };
  // First: an edit of log 901 (refused), then a delete of the same log, then a change to another.
  await outbox.enqueue('exercise_log_edit', '2026-10-18', { exerciseLogId: id(901), ...edit });
  await outbox.enqueue('exercise_log_delete', '2026-10-18', { exerciseLogId: id(901) });
  await outbox.enqueue('exercise_log_delete', '2026-10-18', { exerciseLogId: id(903) });
  await outbox.sync();
  const sent = () => posted.map((m) => `${m.domain}:${m.payload.exerciseLogId}`);
  assert.deepEqual(
    sent().filter((entry, index) => index < 2),
    [`exercise_log_edit:${id(901)}`, `exercise_log_delete:${id(903)}`].filter(Boolean),
    'the other record goes ahead; the delete of the refused log does not overtake its edit',
  );
  const before = posted.length;
  // A sync inside the back-off sends nothing for that log.
  clock += 10_000;
  await outbox.sync();
  assert.equal(posted.length, before, 'the back-off is honoured');
  // Past the back-off the edit is tried again, still ahead of the delete.
  clock += HOUR;
  await outbox.sync();
  assert.equal(sent()[before], `exercise_log_edit:${id(901)}`);
  assert.ok(!sent().slice(0, before + 1).includes(`exercise_log_delete:${id(901)}`));
});

test('activities: one unreadable queued row is set aside, the others upload and new records save', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const base = {
    date: '2026-10-12',
    activityType: 'treadmill',
    title: 'Treadmill',
    durationMin: 20,
  };
  const row = (n: number, hour: string) => ({
    payload: { ...base, id: id(n), startTime: hour, endTime: hour },
    pending: true,
  });
  const bad = { payload: { ...base, id: id(802), durationMin: 'twenty' }, pending: true };
  storage.values.set(
    'activities.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      session: null,
      rows: [row(801, '07:00'), bad],
    }),
  );
  const pushed: string[] = [];
  const server = new Map<string, Record<string, unknown>>();
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => ({ activityLogs: [...server.values()] }),
    post: async (_path: string, body: unknown) => {
      const mutation = (body as { mutations: Mutation[] }).mutations[0];
      pushed.push(String(mutation.payload.id));
      server.set(String(mutation.payload.id), { ...mutation.payload, distanceKm: null, notes: null });
      return { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let seq = 810;
  const store = new ActivityStore(storage, connection, () => id(seq++), () => {}, () => Date.parse('2026-10-12T12:00:00+10:00'));
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  await store.sync();
  assert.deepEqual(pushed, [id(801)]);
  // A new write is accepted (it threw "Account unavailable" while the store was locked).
  await store.saveRecord({ ...base, id: id(803), startTime: '12:00', endTime: '12:20' });
  await store.sync();
  assert.deepEqual(pushed, [id(801), id(803)]);
  const stored = JSON.parse(storage.values.get('activities.v1')!);
  assert.deepEqual(stored.unreadable.map((entry: { raw: unknown }) => entry.raw), [bad]);
  const { unreadableItems } = await import('../src/core/sync/unreadable.ts');
  const listed = unreadableItems('unreadable', store.getSnapshot().unreadable);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, id(802));
  await store.discardUnreadable(listed[0].id);
  assert.equal(JSON.parse(storage.values.get('activities.v1')!).unreadable.length, 0);
});

const day = '2026-10-10';
const clockStart = Date.parse('2026-10-10T12:00:00Z');
const weightOp = (n: number, kg: number, extra: Record<string, unknown> = {}) => ({
  id: id(n),
  domain: 'body_metrics',
  date: day,
  payload: { weightKg: kg, ...extra },
  acknowledged: false,
  attempted: true,
});

test('health: one unreadable queued change is set aside and the rest upload and new writes save', async () => {
  const { HealthStore } = await import('../src/features/health/data/HealthStore.ts');
  const { bodySpec } = await import('../src/features/health/data/models.ts');
  const storage = memory();
  const bad = weightOp(2, 81, { surprise: 1 });
  storage.values.set(
    'health-records.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      body: null,
      sleep: null,
      bodyAt: 0,
      sleepAt: 0,
      operations: [weightOp(1, 80), bad],
    }),
  );
  const pushed: string[] = [];
  const body = bodySpec(day).schema.parse({ today: { date: day }, recent: [{ date: day }] });
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => body,
    post: async (_path: string, envelope: unknown) => {
      pushed.push((envelope as { mutations: Mutation[] }).mutations[0].id);
      return { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let seq = 60;
  const store = new HealthStore(storage, connection, () => id(seq++), () => {}, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  await store.sync();
  assert.deepEqual(pushed, [id(1)]);
  await store.logMetric('steps', 4000, day); // a new write is accepted
  await store.sync();
  assert.equal(pushed.length, 2);
  const stored = JSON.parse(storage.values.get('health-records.v1')!);
  assert.deepEqual(stored.unreadable.map((entry: { raw: unknown }) => entry.raw), [bad]);
  const listed = store.failed();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].label, UNREADABLE_LABEL);
  await store.discardRejected(listed[0].id, true);
  assert.equal(JSON.parse(storage.values.get('health-records.v1')!).unreadable.length, 0);
});

test('health: a check-in answer that is kept is not written over by the server answering none', async () => {
  const { HealthStore } = await import('../src/features/health/data/HealthStore.ts');
  const { bodySpec } = await import('../src/features/health/data/models.ts');
  const storage = memory();
  const body = bodySpec(day).schema.parse({ today: { date: day }, recent: [{ date: day }] });
  let refuse = true;
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => (path === '/api/day-checkin' ? null : body),
    post: async (_path: string, envelope: unknown) => {
      const mutation = (envelope as { mutations: Mutation[] }).mutations[0];
      return refuse
        ? {
            processed: 0,
            errors: [{ id: mutation.id, domain: mutation.domain, date: mutation.date, error: 'invalid', retryable: false }],
          }
        : { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let clock = clockStart;
  let seq = 80;
  const store = new HealthStore(storage, connection, () => id(seq++), () => {}, () => clock);
  await store.refresh();
  await store.saveCheckin(day, {
    phase: 'morning',
    vsNormal: 'same',
    vsNormalTouched: true,
    sleepQualityFeel: 4,
    sleepQualityFeelTouched: true,
    soreMuscles: [],
  });
  for (let attempt = 0; attempt < 5; attempt++) {
    clock += 2 * HOUR;
    await store.sync();
  }
  assert.equal(store.failed().length, 1);
  // A read of the day that finds nothing on the server keeps the answer, and the change stays.
  await store.readCheckin(day);
  assert.equal(store.getSnapshot().operations.length, 1);
  assert.equal((store.getSnapshot().operations[0].payload as Record<string, unknown>).sleepQualityFeel, 4);
  // Retry once the server accepts it.
  refuse = false;
  await store.retryRejected(store.failed()[0].id);
  assert.equal(store.failed().length, 0);
});

test('journal: a refused workout write waits out its back-off, with the writes behind it in order (#4720)', async () => {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const { loggingFixture, programId } = await import('./logging-fixture.ts');
  const f = loggingFixture();
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  let refuse = true;
  const posts: string[] = [];
  const connection = {
    ...f.connection,
    post: async (_path: string, body: unknown) => {
      const m = (body as { mutations: Mutation[] }).mutations[0];
      posts.push(m.domain);
      return refuse
        ? { processed: 0, errors: [{ id: m.id, domain: m.domain, date: m.date, error: 'refused' }] }
        : { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let now = 1_800_000_000_000;
  const store = new WorkoutJournalStore(storage, connection, f.uuid, () => now);
  await store.initialize();
  const workoutId = (await store.start(f.session, programId))!;
  const { exerciseId } = await import('./logging-fixture.ts');
  const set = store.getSnapshot().data.workouts[0].exercises[0].sets[0].id;
  assert.equal(await store.recordSet(workoutId, exerciseId, set), true);
  assert.equal(await store.finish(workoutId), true);
  await store.sync();
  const first = posts.length;
  assert.ok(first >= 1);
  assert.equal(posts[0], 'workout_log', 'the log goes before its completion');
  const pending = () => store.getSnapshot().data.workouts[0].pending;
  assert.equal(pending()[0].rejected?.attempts, 1);
  // Inside the back-off nothing is sent, and the completion has not overtaken the log.
  await store.sync();
  assert.equal(posts.length, first);
  assert.ok(!posts.includes('complete_workout'));
  // Past it, the log is tried again; once the server takes it the completion follows.
  now += 2 * HOUR;
  refuse = false;
  await store.sync();
  assert.deepEqual(posts.slice(first), ['workout_log', 'complete_workout']);
  assert.equal(pending().length, 0);
});

test('health: discarding an unreadable record leaves a set-aside good change that shares its id (#4726)', async () => {
  const { HealthStore } = await import('../src/features/health/data/HealthStore.ts');
  const storage = memory();
  const good = { ...weightOp(1, 80), rejected: { error: 'no', at: 1, attempts: 5 } };
  const bad = weightOp(1, 81, { surprise: 1 });
  storage.values.set(
    'health-records.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      body: null,
      sleep: null,
      bodyAt: 0,
      sleepAt: 0,
      operations: [good, bad],
    }),
  );
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => null,
    post: async () => ({ processed: 1, errors: [] }),
  } as unknown as AccountConnection;
  const store = new HealthStore(storage, connection, () => id(70), () => {}, () => clockStart);
  await store.initialize();
  const listed = store.failed();
  assert.equal(listed.length, 2);
  const raw = listed.find((item) => item.unreadable)!;
  await store.discardRejected(raw.id, true);
  assert.equal(store.getSnapshot().unreadable.length, 0);
  assert.deepEqual(
    store.getSnapshot().operations.map((op) => op.id),
    [id(1)],
    'the good change stays',
  );
});

test('history: discarding an unreadable record leaves a set-aside good change that shares its id (#4726)', async () => {
  const storage = memory();
  const good = { ...historyOp(1), rejected: { error: 'no', at: 1, attempts: 5 } };
  const bad = historyOp(1, { addedByNewerBuild: true });
  storage.values.set(
    'workout-history-outbox.v1',
    JSON.stringify({ version: 1, origin, userId: 'one', operations: [good, bad] }),
  );
  const connection = {
    origin,
    userId: 'one',
    get: async () => ({}),
    post: async () => ({ processed: 1, errors: [] }),
  } as unknown as AccountConnection;
  const outbox = new HistoryOutbox(storage, connection, () => id(70), () => {});
  await outbox.initialize();
  const listed = outbox.failed();
  assert.equal(listed.length, 2);
  await outbox.discardRejected(listed.find((item) => item.unreadable)!.id, true);
  assert.equal(outbox.getSnapshot().unreadable.length, 0);
  assert.deepEqual(outbox.getSnapshot().operations.map((op) => op.id), [id(1)], 'the good change stays');
});
