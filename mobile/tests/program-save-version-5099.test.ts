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
  const taken = new Set<string>();
  let lose = 0;
  let kill = false;
  const make = () => new WorkoutResources(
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
        if (taken.has(request.program.name)) {
          throw new ApiError(409, undefined, undefined, undefined, true, 'That name is taken.');
        }
        if (request.editedFrom && request.editedFrom !== server.updatedAt) {
          throw new ApiError(409, 'program_changed');
        }
        server = { ...stored(request.program), userId: 'one', updatedAt: stamp(++version) };
        if (kill) {
          kill = false;
          await new Promise(() => {});
        }
        if (lose > 0) {
          lose--;
          throw new Error('The request timed out.');
        }
        return { ok: true, program: structuredClone(server) };
      },
    },
    () => 1000,
    () => id(sequence++),
  );
  let resources = make();
  const changes = () => resources.changes;
  return {
    get resources() {
      return resources;
    },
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
    taken,
    loseAnswers: (count: number) => {
      lose = count;
    },
    /** The next save is stored, and its answer never comes: the app is closed over it. */
    killDuringUpload: () => {
      kill = true;
    },
    reopen: async () => {
      resources.changes.cancel();
      resources = make();
      await resources.changes.initialize();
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
const shown = (f: ReturnType<typeof fixture>) =>
  (f.resources.changes.data(programSpec.path) as { programs: SavedProgram[] }).programs[0];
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
  // Set aside, not dropped, and the phone shows the person's edit.
  assert.equal(f.resources.changes.failed().length, 1);
  assert.equal(shown(f).name, 'Renamed here');
  // Saving again, from the server's version the person was shown, is accepted.
  await f.save(shown(f));
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.server().name, 'Renamed here');
  assert.equal(f.resources.changes.failed().length, 0);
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

const lifts = (program: any) => program.sessions[0].exercises.map((e: any) => e.exerciseName);
const edit = (program: any, change: (program: any) => void) => {
  const next = structuredClone(program);
  change(next);
  return next;
};
const flush = async (f: ReturnType<typeof fixture>) => {
  for (let i = 0; i < 6; i++) await f.resources.changes.sync();
};

test('saving again after a set-aside save keeps the edits', async () => {
  const f = fixture();
  await f.open();
  f.offline(true);
  await f.save(edit(shown(f), (p) => {
    p.name = 'Renamed here';
    p.sessions[0].exercises[0].exerciseName = 'Incline press';
  }));
  await settle();
  f.elsewhere((p) => (p.name = 'Renamed elsewhere'));
  f.offline(false);
  await flush(f);
  assert.equal(f.resources.changes.failed().length, 1);
  // Opened and saved again as it shows, then once more after being told.
  await f.save(shown(f));
  assert.equal((await f.resources.changes.changedElsewhere(id(1)))?.name, 'Renamed elsewhere');
  assert.equal(shown(f).name, 'Renamed here');
  assert.deepEqual(lifts(shown(f)), ['Incline press', 'Barbell row']);
  await f.save(shown(f));
  await flush(f);
  assert.equal(f.server().name, 'Renamed here');
  assert.deepEqual(lifts(f.server()), ['Incline press', 'Barbell row']);
  assert.equal(f.resources.changes.failed().length, 0);
});

test('a save refused for another reason, then corrected, is not called changed elsewhere', async () => {
  const f = fixture();
  await f.open();
  f.taken.add('Taken');
  await f.save(edit(shown(f), (p) => (p.name = 'Taken')));
  await flush(f);
  assert.equal(f.resources.changes.failed().length, 1, 'set aside');
  await f.save(edit(shown(f), (p) => (p.name = 'Free')));
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.server().name, 'Free');
  assert.equal(f.resources.changes.failed().length, 0);
});

for (const lost of [false, true]) {
  test(`a change made elsewhere survives a second save made during the merge${lost ? ', the re-post’s answer lost' : ''}`, async () => {
    const f = fixture();
    await f.open();
    f.elsewhere((p) => (p.sessions[0].exercises[1].exerciseName = 'Cable row'));
    const release = f.hold();
    await f.save(edit(shown(f), (p) => (p.name = 'First')));
    await settle();
    await f.save(edit(shown(f), (p) => (p.name = 'Second')));
    if (lost) f.loseAnswers(1);
    release();
    await flush(f);
    assert.equal(f.server().name, 'Second');
    assert.deepEqual(lifts(f.server()), ['Bench press', 'Cable row']);
    assert.equal(f.resources.changes.failed().length, 0);
  });

  test(`a lost answer is not read as a change elsewhere${lost ? ', the merged re-post’s included' : ''}`, async () => {
    const f = fixture();
    await f.open();
    if (lost) f.elsewhere((p) => (p.sessions[0].exercises[1].exerciseName = 'Cable row'));
    f.loseAnswers(1);
    await f.save(edit(shown(f), (p) => (p.name = 'A')));
    await settle();
    await f.save(edit(shown(f), (p) => (p.name = 'B')));
    assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
    await flush(f);
    assert.equal(f.server().name, 'B');
    assert.deepEqual(lifts(f.server()), ['Bench press', lost ? 'Cable row' : 'Barbell row']);
    assert.equal(f.resources.changes.failed().length, 0);
  });
}

test('Discard puts the server’s program back on the phone', async () => {
  const f = fixture();
  await f.open();
  f.taken.add('Taken');
  await f.save(edit(shown(f), (p) => (p.name = 'Taken')));
  await flush(f);
  await f.resources.changes.discardRejected(f.resources.changes.failed()[0].id);
  assert.equal(shown(f).name, 'Made-up plan');
  assert.equal(shown(f).updatedAt, stamp(1));
});

/** A schedule as the server hands it back: its own defaults filled in, a null cycle left out. */
function stored(program: any) {
  if (!program.schedule) return program;
  const { restAfterN, days, ...schedule } = program.schedule;
  return {
    ...program,
    schedule: {
      reminderEnabled: false,
      reminderTime: null,
      ...schedule,
      id: id(90),
      programId: program.id,
      ...(restAfterN == null ? {} : { restAfterN }),
      days: (days ?? []).map((day: any) => ({
        dayOfWeek: day.dayOfWeek,
        ...(day.sessionId ? { sessionId: day.sessionId } : {}),
      })),
    },
  };
}

for (const syncs of [2, 3, 4, 6]) {
  test(`a lost answer is still recognised after ${syncs} failed syncs of a later edit`, async () => {
    const f = fixture();
    await f.open();
    f.loseAnswers(1);
    await f.save(edit(shown(f), (p) => (p.name = 'A')));
    await settle();
    f.offline(true);
    await f.save(edit(shown(f), (p) => (p.name = 'B')));
    await settle();
    for (let i = 0; i < syncs; i++) await f.resources.changes.sync();
    f.offline(false);
    await flush(f);
    assert.equal(f.server().name, 'B');
    assert.equal(f.resources.changes.failed().length, 0);
  });
}

const schedules = {
  weekly: {
    type: 'weekly',
    restAfterN: null,
    days: [
      { dayOfWeek: 1, sessionId: id(2) },
      { dayOfWeek: 3, sessionId: null },
    ],
  },
  rotation: { type: 'rotation', restAfterN: null },
};
for (const [kind, schedule] of Object.entries(schedules)) {
  for (const killed of [false, true]) {
    test(`a first ${kind} schedule is saved when ${killed ? 'the app is closed during the upload' : 'its answer is lost'}`, async () => {
      const f = fixture();
      await f.open();
      if (killed) f.killDuringUpload();
      else f.loseAnswers(1);
      await f.save(edit(shown(f), (p) => (p.schedule = schedule)));
      await settle();
      if (killed) await f.reopen();
      await flush(f);
      assert.equal(f.resources.changes.failed().length, 0);
      assert.equal(f.resources.changes.pendingFor(programSpec.path, id(1)).length, 0);
      assert.equal((f.server() as any).schedule.type, kind);
    });
  }
}

test('a refusal that arrived late is not reported for a later save that is only queued', async () => {
  const f = fixture();
  await f.open();
  f.elsewhere((p) => (p.name = 'Renamed elsewhere'));
  const release = f.hold();
  await f.save(edit(shown(f), (p) => (p.name = 'Renamed here')));
  assert.equal(await f.resources.changes.changedElsewhere(id(1), 20), null);
  release();
  await flush(f);
  assert.equal(f.resources.changes.failed().length, 1);
  f.offline(true);
  await f.save(edit(shown(f), (p) => (p.sessions[0].exercises[0].exerciseName = 'Incline press')));
  assert.equal(await f.resources.changes.changedElsewhere(id(1)), null);
  assert.equal(f.resources.changes.failed().length, 0);
  assert.equal(f.resources.changes.pendingFor(programSpec.path, id(1)).length, 1);
});
