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
  const get = async (path: string, query?: Record<string, string>) => {
    if (path === '/api/workout-data' && query?.tab === 'all') {
      reads++;
      const row = f.all.perSession['session-one'].exercises[0] as Record<string, unknown>;
      row.estimated1rm = mark;
      return { ...f.all, ...(names ? { degraded: names } : {}) };
    }
    return f.reader.get(path, query);
  };
  const reader = { ...f.reader, get };
  return {
    reads: () => reads,
    advance: (ms: number) => (clock += ms),
    set: (next: number, lostReads: string[] | null) => ((mark = next), (names = lostReads)),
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
