import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { TrainingStore } from '../src/features/workouts/data/TrainingStore.ts';
import { programSpec, injurySpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4145: the server keeps a deleted program (`deleted_at`) and offers an undo. This is a made-up server
// with the real routes' behaviour (list skips a deleted program; delete tombstones; restore clears and
// answers 404 for a program that is not deleted), and two phones that each run a TrainingStore.

const id = (value: number) => `20000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const PROGRAM = id(1);

function server() {
  const rows = new Map<string, { program: SavedProgram; deletedAt: string | null }>();
  const calls: string[] = [];
  let online = true;
  return {
    rows,
    calls,
    setOnline: (value: boolean) => {
      online = value;
    },
    connection(userId = 'one') {
      const gate = () => {
        if (!online) throw new Error('offline');
      };
      return {
        origin: 'https://example.com',
        userId,
        timezone: 'Australia/Brisbane',
        get: async (path: string) => {
          gate();
          if (path === injurySpec.path) return [];
          return { programs: [...rows.values()].filter((r) => !r.deletedAt).map((r) => structuredClone(r.program)) };
        },
        post: async (path: string, body: unknown) => {
          gate();
          calls.push(`POST ${path}`);
          if (path === '/api/workout-templates/restore') {
            const row = rows.get((body as { id: string }).id);
            if (!row || !row.deletedAt) throw Object.assign(new Error('Program not found'), { status: 404 });
            row.deletedAt = null;
            return { ok: true, program: structuredClone(row.program) };
          }
          const program = { ...(body as { program: SavedProgram }).program, userId } as SavedProgram;
          rows.set(program.id, { program, deletedAt: null });
          return { ok: true, program: structuredClone(program) };
        },
        delete: async (_path: string, body: unknown) => {
          gate();
          calls.push('DELETE /api/workout-templates');
          const row = rows.get((body as { id: string }).id);
          if (row && !row.deletedAt) row.deletedAt = new Date().toISOString();
          return { ok: true };
        },
      };
    },
  };
}

function saved(): SavedProgram {
  return {
    id: PROGRAM,
    userId: 'one',
    name: 'Made-up block',
    isActive: true,
    phaseMode: 'manual',
    sessions: [{ id: id(2), name: 'Upper', position: 0, exercises: [{ id: id(3), exerciseName: 'Bench press', position: 0 }] }],
  } as unknown as SavedProgram;
}

async function phone(t: { after: (fn: () => void) => void }, s: ReturnType<typeof server>, seedId: number) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const connection = s.connection();
  let n = seedId;
  const store = new TrainingStore(storage.account(connection.origin, 'one'), connection, () => id(n++), () => {});
  await store.initialize();
  await store.seed(programSpec.path, await connection.get(programSpec.path));
  return {
    store,
    names: () => (store.getSnapshot().programs ?? []).map((p) => p.name),
    // What a pull does on this phone: the list the server returns is merged in.
    pull: async () => {
      await store.mergeRemote(programSpec.path, await connection.get(programSpec.path), store.revision(programSpec.path));
    },
  };
}

test('two phones: a delete on one is learned by the other on its next pull, and an undo brings it back to both', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  const b = await phone(t, s, 200);
  assert.deepEqual(a.names(), ['Made-up block']);
  assert.deepEqual(b.names(), ['Made-up block']);

  await a.store.deleteProgram(PROGRAM);
  await a.store.sync();
  assert.ok(s.rows.get(PROGRAM)!.deletedAt, 'the server keeps the row as a tombstone');
  assert.deepEqual(a.names(), []);
  assert.deepEqual(b.names(), ['Made-up block'], 'B has not pulled yet');
  await b.pull();
  assert.deepEqual(b.names(), [], 'B learned the program is gone');

  await a.store.restoreProgram(saved());
  assert.deepEqual(a.names(), ['Made-up block'], 'back on A at once');
  await a.store.sync();
  assert.equal(s.rows.get(PROGRAM)!.deletedAt, null);
  assert.deepEqual(s.calls, ['DELETE /api/workout-templates', 'POST /api/workout-templates/restore']);
  await b.pull();
  assert.deepEqual(b.names(), ['Made-up block'], 'B sees it again after the undo');
  assert.equal(a.store.getSnapshot().operations.length, 0);
});

test('undo before the delete has uploaded takes it back out of the queue: the server hears nothing', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  s.setOnline(false);
  await a.store.deleteProgram(PROGRAM);
  await a.store.sync(); // offline: the attempt fails and the delete stays queued
  assert.equal(a.store.getSnapshot().operations.length, 1);
  assert.deepEqual(a.names(), []);
  await a.store.restoreProgram(saved());
  assert.equal(a.store.getSnapshot().operations.length, 0, 'the queued delete is gone, and no restore is queued');
  assert.deepEqual(a.names(), ['Made-up block']);
  s.setOnline(true);
  await a.store.sync();
  assert.deepEqual(s.calls, []);
  assert.equal(s.rows.get(PROGRAM)!.deletedAt, null);
});

test('undo after the delete went up, then a failed restore stays queued and is retried', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  await a.store.deleteProgram(PROGRAM);
  await a.store.sync();
  s.setOnline(false);
  await a.store.restoreProgram(saved());
  await a.store.sync();
  assert.deepEqual(a.names(), ['Made-up block'], 'shown restored while offline');
  assert.equal(a.store.getSnapshot().operations.map((o) => o.kind).join(), 'program_restore');
  s.setOnline(true);
  await a.store.sync();
  assert.equal(a.store.getSnapshot().operations.length, 0);
  assert.equal(s.rows.get(PROGRAM)!.deletedAt, null);
});

test('a restore the server answers 404 to (already restored, replayed) is done: dropped from the queue, not dead-lettered', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  await a.store.deleteProgram(PROGRAM);
  await a.store.sync();
  s.setOnline(false);
  await a.store.restoreProgram(saved());
  await a.store.sync();
  assert.equal(a.store.getSnapshot().operations.length, 1, 'the restore waits in the queue');
  s.setOnline(true);
  // The restore went up once already (reply lost), so the row is live when the replay arrives.
  s.rows.get(PROGRAM)!.deletedAt = null;
  const connection = a.store as unknown as { connection: { post: (p: string, b: unknown) => Promise<unknown> } };
  connection.connection.post = async () => {
    throw new ApiError(404, undefined, undefined, '/api/workout-templates/restore', true, 'Program not found');
  };
  await a.store.sync();
  assert.equal(a.store.getSnapshot().operations.length, 0, 'the 404 restore is treated as done and removed');
  assert.deepEqual(a.names(), ['Made-up block']);
});

test('a restore the server refuses with a 409 is rolled back on the phone and the reason is shown', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  await a.store.deleteProgram(PROGRAM);
  await a.store.sync();
  s.setOnline(false);
  await a.store.restoreProgram(saved());
  await a.store.sync(); // offline: the attempt fails and the restore stays queued
  assert.deepEqual(a.names(), ['Made-up block']);
  s.setOnline(true);
  const wire = a.store as unknown as { connection: { post: (p: string, b: unknown) => Promise<unknown> } };
  wire.connection.post = async () => {
    throw new ApiError(409, undefined, undefined, '/api/workout-templates/restore', true, 'A program named "Made-up block" already exists. Rename it before undoing the delete.');
  };
  await a.store.sync();
  assert.deepEqual(a.names(), [], 'the phone no longer shows a program the server still has deleted');
  assert.equal(a.store.getSnapshot().operations.length, 0, 'the refused restore is not retried');
  assert.match(a.store.getSnapshot().error ?? '', /already exists/);
});

test('a restored program takes the active flag the server answered with, not the one it had when deleted', async (t) => {
  const s = server();
  s.rows.set(PROGRAM, { program: saved(), deletedAt: null });
  const a = await phone(t, s, 100);
  await a.store.deleteProgram(PROGRAM);
  await a.store.sync();
  s.setOnline(false);
  await a.store.restoreProgram(saved()); // the snapshot says isActive: true
  await a.store.sync(); // offline: stays queued
  const wire = a.store as unknown as { connection: { post: (p: string, b: unknown) => Promise<unknown> } };
  wire.connection.post = async () => ({ ok: true, program: { ...saved(), isActive: false } });
  s.setOnline(true);
  await a.store.sync();
  assert.equal((a.store.getSnapshot().programs ?? []).find((p) => p.id === PROGRAM)?.isActive, false);
});
