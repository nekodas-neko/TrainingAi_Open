// #5099: a program save says which version it was edited from. The real store and queue run against a
// stub server that refuses an older one, as the route does. Every value is made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { draftConflicts } from '../src/features/workouts/data/draft-rules.ts';
import {
  mergeProgramEdit,
  PROGRAM_CHANGED_ELSEWHERE,
} from '../src/features/workouts/data/program-merge.ts';

const id = (value: number) => `10000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const stamp = (n: number) => `2030-01-01T00:00:${String(n).padStart(2, '0')}.000Z`;
const lift = (n: number, name: string, position: number) => ({
  id: id(n),
  exerciseName: name,
  position,
});
const start = () => ({
  id: id(1),
  userId: 'one',
  name: 'Made-up plan',
  isActive: true,
  phaseMode: 'manual' as const,
  updatedAt: stamp(1),
  sessions: [
    {
      id: id(2),
      name: 'Upper',
      position: 0,
      exercises: [lift(3, 'Bench press', 0), lift(4, 'Barbell row', 1)],
    },
  ],
});
type Sent = { program: any; editedFrom?: string };

function fixture() {
  const disk = new Map<string, string>();
  let server: any = start();
  let version = 1;
  let sequence = 20;
  let offline = false;
  let held: Promise<void> | undefined;
  const sent: Sent[] = [];
  const resources = new WorkoutResources(
    {
      get: async (key: string) => disk.get(key) ?? null,
      set: async (key: string, value: string) => void disk.set(key, value),
      remove: async (key: string) => void disk.delete(key),
    },
    {
      origin: 'https://example.com',
      userId: 'one',
      timezone: 'Australia/Brisbane',
      get: async () => ({ programs: [structuredClone(server)] }),
      post: async (_path: string, body: unknown) => {
        if (offline) throw new Error('Offline');
        const request = body as Sent;
        sent.push(structuredClone(request));
        await held;
        if (request.editedFrom && request.editedFrom !== server.updatedAt) {
          throw new ApiError(409, 'program_changed');
        }
        server = { ...request.program, userId: 'one', updatedAt: stamp(++version) };
        return { ok: true, program: structuredClone(server) };
      },
    },
    () => 1000,
    () => id(sequence++),
  );
  const changes = () => resources.changes;
  return {
    resources,
    sent,
    server: () => server,
    /** A change made somewhere this phone has not read. */
    elsewhere: (change: (program: any) => void) => {
      change(server);
      server.updatedAt = stamp(++version);
    },
    offline: (value: boolean) => {
      offline = value;
    },
    hold: () => {
      let release = () => {};
      held = new Promise<void>((resolve) => (release = resolve));
      return () => {
        held = undefined;
        release();
      };
    },
    open: async () => {
      await resources.load(programSpec);
      return structuredClone(server) as SavedProgram;
    },
    save: (program: any) => changes().saveProgram(program, {}),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a save carries the version it was edited from', async () => {
  const f = fixture();
  const program = await f.open();
  await f.save({ ...program, name: 'Renamed' });
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.sent[0].editedFrom, stamp(1));
  assert.equal(f.server().name, 'Renamed');
});

test('a change elsewhere to something else is merged and sent once more', async () => {
  const f = fixture();
  const program = await f.open();
  f.elsewhere((p) => (p.sessions[0].exercises[1].exerciseName = 'Cable row'));
  await f.save({ ...program, name: 'Renamed' });
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.sent.length, 2);
  assert.equal(f.server().name, 'Renamed');
  assert.equal(f.server().sessions[0].exercises[1].exerciseName, 'Cable row');
  assert.equal(f.resources.changes.failed().length, 0);
});

test('the same thing changed on both sides writes nothing and hands back the server’s program', async () => {
  const f = fixture();
  const program = await f.open();
  f.elsewhere((p) => (p.name = 'Renamed elsewhere'));
  await f.save({ ...program, name: 'Renamed here' });
  const current = await f.resources.changes.changedElsewhere(id(1));
  assert.equal(current?.name, 'Renamed elsewhere');
  assert.equal(f.server().name, 'Renamed elsewhere');
  assert.equal(f.sent.length, 1, 'refused once, not resent');
  assert.equal(f.resources.changes.failed().length, 0);
  assert.equal(f.resources.changes.pendingFor(programSpec.path, id(1)).length, 0);
  // Saving again from the server's version is accepted.
  await f.save({ ...current, name: 'Renamed here' });
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.server().name, 'Renamed here');
});

test('a queued save refused later is set aside, kept, and Retry does not loop or overwrite', async () => {
  const f = fixture();
  const program = await f.open();
  f.offline(true);
  await f.save({ ...program, name: 'Renamed here' });
  await settle();
  f.elsewhere((p) => (p.name = 'Renamed elsewhere'));
  f.offline(false);
  await f.resources.changes.sync();
  await f.resources.changes.sync();
  assert.equal(f.sent.length, 1);
  const [failed] = f.resources.changes.failed();
  assert.equal(failed.error, PROGRAM_CHANGED_ELSEWHERE);
  await f.resources.changes.retryRejected(failed.id);
  await f.resources.changes.sync();
  assert.equal(f.sent.length, 2);
  assert.equal(f.resources.changes.failed().length, 1);
  assert.equal(f.server().name, 'Renamed elsewhere');
});

test('a second save made while the first uploads starts from the first one’s version', async () => {
  const f = fixture();
  const program = await f.open();
  const release = f.hold();
  await f.save({ ...program, name: 'First' });
  await settle();
  await f.save({ ...program, name: 'Second' });
  release();
  await f.resources.changes.sync();
  await settle();
  assert.deepEqual(f.sent.map((s) => s.editedFrom), [stamp(1), stamp(2)]);
  assert.equal(f.server().name, 'Second');
});

test('saves made offline go in order, each from the version before it', async () => {
  const f = fixture();
  const program = await f.open();
  f.offline(true);
  await f.save({ ...program, name: 'First' });
  await f.save({ ...program, name: 'Second' });
  await settle();
  f.offline(false);
  await f.resources.changes.sync();
  assert.deepEqual(f.sent.map((s) => [s.editedFrom, s.program.name]), [
    [stamp(1), 'First'],
    [stamp(2), 'Second'],
  ]);
});

test('a save waiting behind a refused one is kept too, and nothing loops', async () => {
  const f = fixture();
  const program = await f.open();
  f.elsewhere((p) => (p.name = 'Renamed elsewhere'));
  const release = f.hold();
  await f.save({ ...program, name: 'First' });
  await settle();
  await f.save({ ...program, name: 'Second' });
  release();
  await f.resources.changes.sync();
  await settle();
  await f.resources.changes.sync();
  assert.equal(f.server().name, 'Renamed elsewhere');
  assert.equal(f.resources.changes.failed().length, 2);
  assert.equal(f.sent.length, 2);
});

test('a new program sends no version', async () => {
  const f = fixture();
  await f.open();
  await f.save({ ...start(), id: id(9), name: 'New one' });
  await f.resources.changes.sync();
  assert.equal(f.sent[0].editedFrom, undefined);
});

test('the merge keeps both sides’ rows and finds what both changed', () => {
  const base = start();
  const added = structuredClone(base) as any;
  added.sessions[0].exercises.push(lift(5, 'Face pull', 2));
  const renamed = { ...structuredClone(base), name: 'Renamed' };
  const merged = mergeProgramEdit(base, renamed, added) as any;
  assert.equal(merged.name, 'Renamed');
  assert.deepEqual(merged.sessions[0].exercises.map((e: any) => [e.exerciseName, e.position]), [
    ['Bench press', 0],
    ['Barbell row', 1],
    ['Face pull', 2],
  ]);
  // A lift removed here and changed there is a conflict, not a silent choice.
  const removed = structuredClone(base);
  removed.sessions[0].exercises.pop();
  const changed = structuredClone(base);
  changed.sessions[0].exercises[1].exerciseName = 'Cable row';
  assert.equal(mergeProgramEdit(base, removed, changed), null);
  assert.equal(mergeProgramEdit(base, changed, removed), null);
  assert.equal(draftConflicts({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 2 }), false);
});
