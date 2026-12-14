// #4736 / #4739: the workout journal follows the one Retry rule (core/sync/retry-rule.ts), and a
// `superseded` answer to a workout upload is a Sync health notice, never a failure.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SUPERSEDED_WARNING } from '@trainingai/shared/sync/edited-at';
import { SUPERSEDED_NOTICE } from '../src/core/sync/set-aside.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { PENDING_ROW_KEYS, pendingDomain, readJournal, sharesPendingRow } from '../src/features/workouts/logging/workout.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';
import { sqliteFixture } from './storage-fixture.ts';

const NEWER_LOG = '30000000-0000-4000-8000-000000000999';
async function setup(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const scope = storage.account(f.connection.origin, f.connection.userId);
  let now = Date.now();
  const open = async () => {
    const controller = new WorkoutJournalStore(scope, f.connection, f.uuid, () => now);
    await controller.initialize();
    return controller;
  };
  return { ...f, scope, open, clock: (advance = 0) => (now += advance) };
}
type Rig = Awaited<ReturnType<typeof setup>>;
type Answer = (mutation: { id: string; domain: string; date: string }) => object | 'offline';
// Finishes one workout offline, so its log and completion wait in the queue.
async function finished(f: Rig, controller: WorkoutJournalStore) {
  const id = await controller.start(f.session, programId);
  assert.ok(id);
  const set = controller.getSnapshot().data.workouts[0].exercises[0].sets[0];
  controller.updateSet(id, exerciseId, set.id, 'weight', '60');
  await controller.startSet(id, exerciseId, set.id);
  f.clock(30_000);
  assert.equal(await controller.recordSet(id, exerciseId, set.id), true);
  await controller.finish(id);
  return controller.getSnapshot().data.workouts[0];
}
function answers(f: Rig, answer: Answer) {
  const sent: string[] = [];
  f.connection.post = async (_path, body) => {
    const mutation = (body as { mutations: { id: string; domain: string; date: string }[] }).mutations[0];
    const result = answer(mutation);
    if (result === 'offline') throw new Error('offline');
    sent.push(mutation.id);
    return result;
  };
  return sent;
}
const refusal = (m: { id: string; domain: string; date: string }) => ({
  processed: 0,
  errors: [{ id: m.id, domain: m.domain, date: m.date, error: 'Workout session not found' }],
});
// The journal queues each key once, and its reader refuses a saved queue that holds two writes for
// one log, so no real run reaches this state. The rule is a guard for it; the second write is put
// into the open journal through its private `write`, which does not read the queue back.
async function withSecondLogWrite(_f: Rig, controller: WorkoutJournalStore) {
  const log = controller
    .getSnapshot()
    .data.workouts[0].pending.find((item) => item.domain === 'workout_log')!;
  await controller['write']((data) => ({
    ...data,
    workouts: data.workouts.map((workout) => ({
      ...workout,
      pending: workout.pending.flatMap((item) =>
        item.id === log.id
          ? [item, { id: NEWER_LOG, domain: 'workout_log' as const, exerciseId: log.exerciseId }]
          : [item],
      ),
    })),
  }));
  return { older: log.id, reopened: controller };
}
async function refusedLog(f: Rig) {
  const controller = await f.open();
  await controller.sync();
  // Offline while the workout finishes, so nothing is sent before the refusal is in place.
  const refused = new Set<string>();
  let offline = true;
  const sent = answers(f, (m) =>
    offline ? 'offline' : refused.has(m.id) ? refusal(m) : { processed: 1, errors: [] },
  );
  const workout = await finished(f, controller);
  const log = workout.pending.find((item) => item.domain === 'workout_log')!;
  refused.add(log.id);
  await controller.sync();
  offline = false;
  for (let n = 0; n < 6; n++) {
    f.clock(2 * 3_600_000);
    await controller.sync();
  }
  assert.deepEqual(controller.failed().map((item) => item.id), [log.id], 'the log is set aside');
  return { controller, sent, log };
}

test('Retry drops a set-aside workout log while a newer write for the same log is queued (#4736)', async (t) => {
  const f = await setup(t);
  const { controller } = await refusedLog(f);
  const { older, reopened } = await withSecondLogWrite(f, controller);
  const sent = answers(f, () => 'offline');
  await reopened.retryRejected(older);
  assert.equal(reopened.failed().length, 0, 'the older write leaves Sync health');
  assert.match((reopened.getSnapshot().data.notices ?? []).join(), /older workout upload was replaced by a newer entry/);
  const left = reopened.getSnapshot().data.workouts[0].pending.map((item) => item.id);
  assert.ok(!left.includes(older) && left.includes(NEWER_LOG));
  const after = answers(f, () => ({ processed: 1, errors: [] }));
  await reopened.sync();
  assert.ok(!after.includes(older), 'the older write is never sent');
  assert.ok(after.includes(NEWER_LOG));
  assert.deepEqual(sent, []);
});

test('an accepted workout log drops an older set-aside write for the same log (#4736)', async (t) => {
  const f = await setup(t);
  const { controller } = await refusedLog(f);
  const { older, reopened } = await withSecondLogWrite(f, controller);
  const sent = answers(f, (m) => (m.id === older ? refusal(m) : { processed: 1, errors: [] }));
  // The newer write sits after the set-aside one; sending it drops the older one.
  await reopened.sync();
  assert.ok(sent.includes(NEWER_LOG));
  assert.equal(reopened.failed().length, 0);
  assert.match((reopened.getSnapshot().data.notices ?? []).join(), /older workout upload was replaced/);
  assert.equal(reopened.getSnapshot().data.workouts[0].syncError, null, 'a notice is not an error');
});

test('a set-aside write is kept when the other write belongs to another row (#4736)', async (t) => {
  const f = await setup(t);
  const { controller, log } = await refusedLog(f);
  const sent = answers(f, () => ({ processed: 1, errors: [] }));
  await controller.retryRejected(log.id);
  // Nothing newer shares its row: Retry sends it as before, with no notice.
  assert.ok(sent.includes(log.id));
  assert.equal(controller.getSnapshot().data.notices, undefined);
});

test('every pending write kind has a row key, and a sample yields a real one (#4736)', async (t) => {
  assert.deepEqual(Object.keys(PENDING_ROW_KEYS).sort(), [...pendingDomain.options].sort());
  const f = await setup(t);
  const controller = await f.open();
  const workout = await finished(f, controller);
  for (const domain of pendingDomain.options) {
    const item = workout.pending.find((x) => x.domain === domain);
    assert.ok(item, `the sample workout queues a ${domain}`);
    const key = PENDING_ROW_KEYS[domain](workout, item);
    assert.ok(key && key.startsWith(`${domain}:`), `${domain} names its row`);
  }
  const [log, completion] = [workout.pending[0], workout.pending[1]];
  assert.equal(sharesPendingRow(workout, log, { ...log, id: NEWER_LOG }), true);
  assert.equal(sharesPendingRow(workout, log, completion), false, 'a log and a completion are two rows');
  assert.equal(sharesPendingRow(workout, log, { ...log, id: NEWER_LOG, exerciseId: undefined }), false);
});

// #4739: the server accepted a finished workout's log but kept a newer copy of it.
test('a superseded workout log is a Sync health notice, not an error, and the write still leaves the queue (#4739)', async (t) => {
  const f = await setup(t);
  const controller = await f.open();
  await controller.sync();
  let offline = true;
  const supersede = new Set<string>();
  answers(f, (m) =>
    offline
      ? 'offline'
      : {
          processed: 1,
          errors: [],
          warnings: supersede.has(m.id)
            ? [{ id: m.id, domain: m.domain, date: m.date, warning: SUPERSEDED_WARNING }]
            : [],
        },
  );
  const workout = await finished(f, controller);
  const log = workout.pending.find((item) => item.domain === 'workout_log')!;
  supersede.add(log.id);
  await controller.sync();
  offline = false;
  await controller.sync();
  const data = controller.getSnapshot().data;
  assert.equal(data.workouts[0].pending.length, 0, 'the write left the queue as before');
  assert.ok(data.workouts[0].syncedAt, 'the workout counts as uploaded');
  assert.equal(data.workouts[0].syncError, null, 'nothing failed');
  assert.deepEqual(data.notices, [SUPERSEDED_NOTICE]);
  assert.equal(controller.failed().length, 0);
  // Kept on the phone until seen, then gone.
  const saved = readJournal(await f.scope.get('workout-journal.v1'), f.connection);
  assert.deepEqual(saved.notices, [SUPERSEDED_NOTICE]);
  await controller.acknowledgeSetAside();
  assert.equal(controller.getSnapshot().data.notices, undefined);
  const after = readJournal(await f.scope.get('workout-journal.v1'), f.connection);
  assert.equal(after.notices, undefined);
});

test('a workout upload the server did not supersede leaves no notice and the same saved journal (#4739)', async (t) => {
  const f = await setup(t);
  const controller = await f.open();
  await controller.sync();
  let offline = true;
  answers(f, () => (offline ? 'offline' : { processed: 1, errors: [], warnings: [{ id: 'x', warning: 'something else' }] }));
  await finished(f, controller);
  await controller.sync();
  offline = false;
  await controller.sync();
  const data = controller.getSnapshot().data;
  assert.equal(data.workouts[0].pending.length, 0);
  assert.equal(data.notices, undefined);
  assert.ok(!('notices' in JSON.parse((await f.scope.get('workout-journal.v1'))!)), 'nothing extra is saved');
});
