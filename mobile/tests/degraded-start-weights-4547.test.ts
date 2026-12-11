// #4547 group 3. A lost typed-starting-weight read is named by `workout-data` (a session's preview and the
// whole program) and `next-session/prescription`. The phone keeps the good suggestion for up to half an
// hour. A workout being started reads the server itself and is never held. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { nextPrescriptionSpec, sessionPreparationSpec } from '../src/features/workouts/data/models.ts';
import { WorkoutCatalogStore } from '../src/features/workouts/WorkoutCatalogStore.ts';
import { heldViewLifecycle, noon } from './held-spec-lifecycle.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { workoutFixture } from './workout-fixture.ts';

const lost = ['starting estimates'];

heldViewLifecycle({
  name: 'next-session/prescription',
  spec: () => nextPrescriptionSpec,
  healthy: (n) => ({ isRestDay: false, sessionName: 'Upper body', exercises: [{ name: 'Bench press', exerciseType: 'weighted', sets: [{ weightKg: n, reps: 8, restSec: 90 }] }] }),
  marked: (n, names) => ({ isRestDay: false, sessionName: 'Upper body', degraded: names, exercises: [{ name: 'Bench press', exerciseType: 'weighted', sets: [{ weightKg: n, reps: 8, restSec: 90 }] }] }),
  markOf: (d) => (d as { exercises: { sets: { weightKg: number }[] }[] } | null)?.exercises[0].sets[0].weightKg,
  names: lost,
});
heldViewLifecycle({
  name: 'workout-data (one session)',
  spec: () => sessionPreparationSpec('session-one'),
  healthy: (n) => ({ exercises: [{ name: 'Bench press', weightKg: n }], aiPrescriptionPending: false }),
  marked: (n, names) => ({ exercises: [{ name: 'Bench press', weightKg: n }], aiPrescriptionPending: false, degraded: names }),
  markOf: (d) => (d as { exercises: { weightKg: number }[] } | null)?.exercises[0].weightKg,
  names: lost,
});

test('#4547 workout-data: the deload read is its own view, held the same way', () => {
  assert.equal(sessionPreparationSpec('session-one', true).query.aiDeload, '1');
  assert.equal(sessionPreparationSpec('session-one').degraded({ degraded: lost } as never), true);
});

// The whole program (`?tab=all`) is saved by the catalogue store, not as a view.
async function catalogue(t: { after: (f: () => void) => void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = workoutFixture();
  const scope = storage.account(f.reader.origin, f.reader.userId);
  let reads = 0;
  let clock = noon;
  let mark = 100;
  let names: string[] | null = null;
  let where: 'all' | 'meta' = 'all';
  let gate: Promise<void> | null = null;
  const get = async (path: string, query?: Record<string, string>) => {
    if (path === '/api/workout-data' && query?.tab === 'meta' && where === 'meta' && names) {
      return { ...((await f.reader.get(path, query)) as object), degraded: names };
    }
    if (path === '/api/workout-data' && query?.tab === 'all') {
      reads++;
      const row = f.all.perSession['session-one'].exercises[0] as Record<string, unknown>;
      row.estimated1rm = mark;
      // What the server held when it was asked; a gate lets the test move on while this read is out.
      const answered = { ...f.all, ...(names && where === 'all' ? { degraded: names } : {}) };
      if (gate) await gate;
      return answered;
    }
    return f.reader.get(path, query);
  };
  const reader = { ...f.reader, get };
  return {
    reads: () => reads,
    hold: (promise: Promise<void> | null) => (gate = promise),
    advance: (ms: number) => (clock += ms),
    set: (next: number, lostReads: string[] | null, on: 'all' | 'meta' = 'all') => ((mark = next), (names = lostReads), (where = on)),
    storage: scope,
    open: () => new WorkoutCatalogStore(scope, reader, () => clock),
    markOf: (store: WorkoutCatalogStore) => store.getSnapshot().catalog?.program?.sessions[0].exercises[0].estimated1rm,
  };
}

test('#4547 program: a marked answer never replaces the good program on screen or on disk', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  assert.equal(c.markOf(store), 100);
  c.set(0, lost);
  c.advance(10 * 60_000);
  await store.refresh();
  assert.equal(c.reads(), 2, 'the marked answer was read');
  assert.equal(c.markOf(store), 100);
  const restarted = c.open();
  await restarted.initialize();
  assert.equal(c.markOf(restarted), 100, 'the disk copy is still the good one');
});

test('#4547 program: with no good copy the marked program is shown and saved marked, read again on opening', async (t) => {
  const c = await catalogue(t);
  c.set(0, lost);
  const store = c.open();
  await store.initialize();
  assert.equal(store.getSnapshot().status, 'ready');
  assert.equal(c.markOf(store), 0);
  assert.equal(store.getSnapshot().catalog?.partial, true);
  c.set(100, null);
  c.advance(60_000);
  const again = c.open();
  await again.initialize();
  assert.equal(c.reads(), 2, 'a saved marked program is not trusted as fresh');
  assert.equal(c.markOf(again), 100);
  assert.equal(again.getSnapshot().catalog?.partial, undefined);
});

test('#4547 program: a good copy older than half an hour, or from another local day, is not held', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(0, lost);
  c.advance(HELD_COPY_MS + 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 0);
  // Another day: 23:50 then 00:10 in Brisbane is twenty minutes and a day apart.
  const d = await catalogue(t);
  d.advance(11 * 60 * 60_000 + 50 * 60_000); // 23:50 local
  const late = d.open();
  await late.initialize();
  d.set(0, lost);
  d.advance(20 * 60_000); // 00:10 the next day
  await late.refresh();
  assert.equal(d.markOf(late), 0);
});

test('#4547 program: an unmarked answer is read and saved as before', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(120, null);
  c.advance(10 * 60_000);
  await store.refresh();
  assert.equal(c.reads(), 2);
  assert.equal(c.markOf(store), 120);
  const restarted = c.open();
  await restarted.initialize();
  assert.equal(c.markOf(restarted), 120);
});

// Fix round: the person's own write ends the hold, and bad input never breaks the store.
test('#4547 program: the journal upload (invalidate) shows the next answer even when it is marked', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(0, lost);
  c.advance(5 * 60_000);
  await store.invalidate();
  assert.equal(c.markOf(store), 0, 'the new, marked answer shows, not the held pre-workout copy');
  // Without a write, a refresh stays held (a fresh store, so the answer above is not the good copy).
  const d = await catalogue(t);
  const held = d.open();
  await held.initialize();
  d.set(0, lost);
  d.advance(5 * 60_000);
  await held.refresh();
  assert.equal(d.markOf(held), 100);
});

test('#4547 program: a background invalidation (a health import) expires the catalogue but keeps the held copy', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(0, lost);
  c.advance(5 * 60_000);
  await store.invalidate({ background: true });
  assert.equal(c.reads(), 2, 'it was read again');
  assert.equal(c.markOf(store), 100, 'the good catalogue is still shown');
  c.advance(15 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 100, 'and at +20 minutes');
  const restarted = c.open();
  await restarted.initialize();
  assert.equal(c.markOf(restarted), 100, 'and is still the saved one');
});

test('#4547 program: a good answer that was still in flight when the person wrote is not the good copy', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  // A refresh is out with a good, pre-write answer ...
  let release!: () => void;
  c.hold(new Promise<void>((resolve) => (release = resolve)));
  c.advance(60_000);
  const refreshing = store.refresh();
  await new Promise((resolve) => setTimeout(resolve, 20));
  // ... the journal uploads (the person's write) while it is out, and the next answer is marked.
  const written = store.invalidate();
  c.set(0, lost);
  c.hold(null);
  release();
  await Promise.all([refreshing, written]);
  c.advance(5 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 0, 'the pre-write answer did not become the copy that is held');
});

test('#4547 program: a good answer after a write is held again', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  await store.invalidate();
  c.set(130, null);
  c.advance(60_000);
  await store.invalidate();
  assert.equal(c.markOf(store), 130);
  c.set(0, lost);
  c.advance(5 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 130);
});

test('#4547 program: a saved row with an absurd time does not stop the catalogue loading', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = workoutFixture();
  const scope = storage.account(f.reader.origin, f.reader.userId);
  const reader = { ...f.reader };
  const seeded = new WorkoutCatalogStore(scope, reader, () => noon);
  await seeded.initialize();
  const raw = JSON.parse((await scope.get('workout-catalog.v1')) as string);
  await scope.set('workout-catalog.v1', JSON.stringify({ ...raw, savedAt: 1e300 }));
  const reopened = new WorkoutCatalogStore(scope, reader, () => noon);
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().status, 'ready');
  assert.ok(reopened.getSnapshot().catalog);
});

test('#4547 program: an invalid time zone does not make a refresh fail', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = workoutFixture();
  const scope = storage.account(f.reader.origin, f.reader.userId);
  let marked = false;
  const reader = { ...f.reader, timezone: 'Not/AZone', get: async (path: string, query?: Record<string, string>) => {
    const answer = (await f.reader.get(path, query)) as Record<string, unknown>;
    return path === '/api/workout-data' && query?.tab === 'all' && marked ? { ...answer, degraded: lost } : answer;
  } };
  let clock = noon;
  const store = new WorkoutCatalogStore(scope, reader, () => clock);
  await store.initialize();
  assert.equal(store.getSnapshot().notice, null, 'the first read raised no notice');
  assert.equal(store.getSnapshot().refreshing, false);
  marked = true;
  clock += 60_000;
  await store.refresh();
  assert.equal(store.getSnapshot().status, 'ready');
  assert.ok(store.getSnapshot().catalog);
  assert.equal(store.getSnapshot().notice, null, 'no failure notice');
  assert.equal(store.getSnapshot().catalog?.savedAt, clock, 'the refreshed catalogue was taken');
});

// Fix round, item 7: each of these changes one line of the store; a test must fail for each.
test('#4547 program: sign-out (cancel) drops the held copy, so the next person never sees it', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  store.cancel();
  await c.storage.remove('workout-catalog.v1');
  c.set(0, lost);
  c.advance(5 * 60_000);
  await store.initialize();
  assert.equal(c.markOf(store), 0, 'nothing was held across the account change');
});

test('#4547 program: a saved marked copy is not a good copy to hold', async (t) => {
  const c = await catalogue(t);
  c.set(0, lost);
  await c.open().initialize();
  c.set(7, lost);
  c.advance(60_000);
  const again = c.open();
  await again.initialize();
  assert.equal(c.markOf(again), 7, 'the newer marked answer shows, not the saved marked one');
});

test('#4547 program: a marked answer never becomes the good copy', async (t) => {
  const c = await catalogue(t);
  c.set(0, lost);
  const store = c.open();
  await store.initialize();
  c.set(7, lost);
  c.advance(5 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 7);
});

test('#4547 program: a mark on the first read (meta) holds the good copy too', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(0, lost, 'meta');
  c.advance(5 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 100);
  const restarted = c.open();
  await restarted.initialize();
  assert.equal(c.markOf(restarted), 100, 'and the saved copy is the good one');
});

test('#4547 program: a clock set back does not hold a copy for however far it moved', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.set(0, lost);
  c.advance(-10 * 60_000);
  await store.refresh();
  assert.equal(c.markOf(store), 0);
});

test('#4547 program: a held answer is read again after the backoff, not after the full freshness time', async (t) => {
  const c = await catalogue(t);
  const store = c.open();
  await store.initialize();
  c.advance(4 * 60_000);
  c.set(0, lost);
  await store.refresh();
  assert.equal(c.reads(), 2);
  c.set(100, null);
  c.advance(31_000);
  await store.refreshIfStale();
  assert.equal(c.reads(), 3, 'read again soon');
});

test('#4547 program: a saved marked copy is read again on opening even soon after it was saved', async (t) => {
  const c = await catalogue(t);
  c.set(0, lost);
  await c.open().initialize();
  c.set(100, null);
  c.advance(10_000);
  const again = c.open();
  await again.initialize();
  assert.equal(c.reads(), 2);
  assert.equal(c.markOf(again), 100);
});

// Review round 3: the same rule when the catalogue is read back from disk.
test('#4547 program: a write before the catalogue is first read ends the hold of the saved copy', async (t) => {
  const c = await catalogue(t);
  await c.open().initialize();
  c.set(0, lost);
  c.advance(5 * 60_000);
  const cold = c.open();
  await cold.invalidate();
  assert.equal(c.markOf(cold), 0, 'the new, marked answer shows, not the saved pre-workout copy');
});

test('#4547 program: after a restart, a catalogue saved before the person\'s write is not held', async (t) => {
  const c = await catalogue(t);
  const first = c.open();
  await first.initialize();
  // The write is recorded, but its re-read is still out when the app is closed.
  let release = () => {};
  c.hold(new Promise<void>((resolve) => (release = resolve)));
  c.advance(60_000);
  const pending = first.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 20));
  first.cancel();
  release();
  await pending.catch(() => undefined);
  c.hold(null);
  c.set(0, lost);
  c.advance(4 * 60_000);
  const restarted = c.open();
  await restarted.initialize();
  assert.equal(c.markOf(restarted), 0);
});

test('#4547 program: with no write, a restart still holds the saved good catalogue', async (t) => {
  const c = await catalogue(t);
  await c.open().initialize();
  c.set(0, lost);
  c.advance(5 * 60_000);
  const restarted = c.open();
  await restarted.initialize();
  await restarted.refresh();
  assert.equal(c.markOf(restarted), 100);
});
