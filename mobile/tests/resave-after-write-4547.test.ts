// #4547 fix round 2. The re-save that follows the person's own edit or delete takes the server's new
// answer even when it is marked: by definition it is newer than any saved copy of the day. The restore
// path, which has no write behind it, keeps the hold. Uses the outbox's own call order (the re-save runs
// when a change is confirmed, before the outbox's final invalidation). Made-up values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { daySpec } from '../src/features/workouts/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const origin = 'https://example.com';
const date = '2026-12-10';
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, weights: number[]) => ({
  name: `Made-up lift ${n}`,
  sessionName: 'Made-up session',
  exerciseType: 'weighted',
  weightKg: weights[0],
  setWeights: weights,
  sets: weights.length,
  reps: weights.map(() => 5),
  timeToCompleteSet: null,
  loggedAt: `${date}T01:00:00.000Z`,
  exerciseLogId: id(n),
  workoutSessionId: id(900),
});
const weightsOf = (data: unknown) =>
  Object.fromEntries(
    ((data as { exercises: { exerciseLogId: string; setWeights: number[] }[] } | null)?.exercises ?? []).map((e) => [
      e.exerciseLogId.slice(-3),
      e.setWeights,
    ]),
  );

async function scenario(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account(origin, 'one');
  const server = { online: false, edited: false, deleted: false };
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => {
      const a = row(1, server.edited ? [50, 50] : [40, 40]);
      const b = row(2, [30]);
      return {
        date,
        exercises: server.deleted ? [a] : [a, b],
        // Once the upload is in, a lost read is named: the answer is marked.
        ...(server.edited ? { degraded: ['calorie budget'] } : {}),
      };
    },
    post: async (_path: string, body: unknown) => {
      if (!server.online) throw new TypeError('Network request failed');
      const domain = (body as { mutations: { domain: string }[] }).mutations[0].domain;
      if (domain === 'exercise_log_edit') server.edited = true;
      if (domain === 'exercise_log_delete') server.deleted = true;
      return { processed: 1, errors: [] };
    },
  };
  const resources = new WorkoutResources(scope, connection as never);
  const outbox = new HistoryOutbox(
    scope,
    connection as never,
    (() => {
      let n = 700;
      return () => id(n++);
    })(),
    (change) => {
      if (change) resources.applyHistory(change);
      resources.invalidate(['/api/day-log', '/api/calendar-data']);
    },
    Date.now,
    (change) => resources.resave(daySpec(change.date)),
  );
  return { scope, connection, server, resources, outbox };
}

test('after an offline edit and delete, a read in between and the upload, a marked answer shows the edit and not the deleted entry', async (t) => {
  const s = await scenario(t);
  await s.outbox.initialize();
  // Offline: edit one entry and delete another.
  await s.outbox.enqueue('exercise_log_edit', date, { exerciseLogId: id(1), weights: [50, 50], reps: [5, 5] });
  await s.outbox.enqueue('exercise_log_delete', date, { exerciseLogId: id(2) });
  // One read in between: it saves the day with the pre-edit values and both entries.
  // (The screen lays the outbox over it; the saved copy is the server's.)
  await s.resources.load(daySpec(date));
  assert.deepEqual(weightsOf(s.resources.state(daySpec(date)).data), { '001': [40, 40], '002': [30] });
  // Online: the upload goes through, the server now has the edit and the delete, and answers marked.
  s.server.online = true;
  await s.outbox.sync();
  assert.equal(s.outbox.getSnapshot().operations.length, 0);
  // Straight after the upload, before any further read: the re-save is what the screen and the disk hold.
  assert.deepEqual(weightsOf(s.resources.state(daySpec(date)).data), { '001': [50, 50] }, 'on screen');
  const restarted = new WorkoutResources(s.scope, s.connection as never);
  await restarted.load(daySpec(date), false, true);
  assert.deepEqual(weightsOf(restarted.state(daySpec(date)).data), { '001': [50, 50] }, 'on disk');
  // And the read the outbox's final invalidation asks for keeps it.
  await s.resources.load(daySpec(date));
  assert.deepEqual(weightsOf(s.resources.state(daySpec(date)).data), { '001': [50, 50] });
});

test('after a single offline edit, a read in between and the upload, a marked answer shows the edit', async (t) => {
  const s = await scenario(t);
  await s.outbox.initialize();
  await s.outbox.enqueue('exercise_log_edit', date, { exerciseLogId: id(1), weights: [50, 50], reps: [5, 5] });
  await s.resources.load(daySpec(date));
  s.server.online = true;
  await s.outbox.sync();
  assert.deepEqual(weightsOf(s.resources.state(daySpec(date)).data), { '001': [50, 50], '002': [30] }, 'on screen');
  const restarted = new WorkoutResources(s.scope, s.connection as never);
  await restarted.load(daySpec(date), false, true);
  assert.deepEqual(weightsOf(restarted.state(daySpec(date)).data), { '001': [50, 50], '002': [30] }, 'on disk');
});

test('a restore with no write behind it keeps the good saved copy when the answer is marked', async (t) => {
  const s = await scenario(t);
  await s.resources.load(daySpec(date));
  assert.deepEqual(Object.keys(weightsOf(s.resources.state(daySpec(date)).data)).sort(), ['001', '002']);
  s.server.edited = true; // from now on the server's answer is marked
  assert.equal(await s.resources.download(daySpec(date)), false, 'reported as not done');
  const restarted = new WorkoutResources(s.scope, s.connection as never);
  await restarted.load(daySpec(date), false, true);
  assert.deepEqual(weightsOf(restarted.state(daySpec(date)).data), { '001': [40, 40], '002': [30] });
});

test('a restore after the person wrote to the day takes the new answer', async (t) => {
  const s = await scenario(t);
  await s.resources.load(daySpec(date));
  s.resources.invalidate(['/api/day-log']);
  s.server.edited = true;
  assert.equal(await s.resources.download(daySpec(date)), true);
});

test('a restore after a background invalidation still keeps the good saved copy', async (t) => {
  const s = await scenario(t);
  await s.resources.load(daySpec(date));
  s.resources.invalidate(['/api/day-log'], undefined, { background: true });
  s.server.edited = true;
  assert.equal(await s.resources.download(daySpec(date)), false);
});
