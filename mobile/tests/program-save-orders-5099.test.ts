// #5099: many random orders of edit, offline, refused, answer lost, app closed and a change made
// elsewhere, through the real store and queue against a stub of the route. No edit of the person's may
// vanish unless Sync health still lists it, and no change made elsewhere may be overwritten unless the
// person had it in front of them. Every value is made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { programSpec } from '../src/features/workouts/data/models.ts';
import { PROGRAM_CHANGED_ELSEWHERE } from '../src/features/workouts/data/program-merge.ts';

const id = (value: number) => `10000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const stamp = (n: number) => new Date(Date.UTC(2030, 0, 1) + n * 1000).toISOString();
const FIELDS = ['name', 'ex0', 'ex1', 'ex2'] as const;
type Field = (typeof FIELDS)[number];
const read = (program: any, field: Field): string =>
  field === 'name' ? program.name : program.sessions[0].exercises[Number(field[2])].exerciseName;
const write = (program: any, field: Field, value: string) => {
  const next = structuredClone(program);
  if (field === 'name') next.name = value;
  else next.sessions[0].exercises[Number(field[2])].exerciseName = value;
  return next;
};
const start = () => ({
  id: id(1),
  userId: 'one',
  name: 'name',
  isActive: true,
  phaseMode: 'manual',
  updatedAt: stamp(1),
  sessions: [
    {
      id: id(2),
      name: 'Upper',
      position: 0,
      exercises: [0, 1, 2].map((n) => ({ id: id(3 + n), exerciseName: `ex${n}`, position: n })),
    },
  ],
});

type Mine = { person: Field[]; elsewhere: Field[] };

async function run(seed: number, fields: Mine) {
  let state = seed * 7919 + 13;
  const random = (n: number) => (state = (state * 48271) % 2147483647) % n;
  const pick = <T>(items: readonly T[]) => items[random(items.length)];
  const disk = new Map<string, string>();
  let server: any = start();
  let version = 1;
  let clock = 1000;
  let sequence = 100;
  let tokens = 0;
  let offline = false;
  let refuse = false;
  let lose = 0;
  const person = new Map<Field, string>(); // the latest thing typed
  const elsewhere = new Map<Field, string>();
  const landed = new Set<string>(); // anything the server has ever held
  const seen = new Set<string>(); // elsewhere changes the person has had in front of them
  const discarded = new Set<string>();
  const trail: string[] = [];
  let changedSentences = 0;
  const hold = () => FIELDS.forEach((field) => landed.add(read(server, field)));
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => {
      if (offline) throw new Error('Offline');
      return { programs: [structuredClone(server)] };
    },
    post: async (_path: string, body: any) => {
      if (offline) throw new Error('Offline');
      if (refuse) throw new ApiError(400, undefined, undefined, undefined, true, 'Name taken.');
      if (body.editedFrom && body.editedFrom !== server.updatedAt) {
        throw new ApiError(409, 'program_changed', undefined, undefined, true, 'program_changed');
      }
      server = { ...structuredClone(body.program), userId: 'one', updatedAt: stamp(++version) };
      hold();
      if (lose > 0) {
        lose--;
        throw new Error('The request timed out.');
      }
      return { ok: true, program: structuredClone(server) };
    },
  };
  const open = () =>
    new WorkoutResources(
      {
        get: async (key: string) => disk.get(key) ?? null,
        set: async (key: string, value: string) => void disk.set(key, value),
        remove: async (key: string) => void disk.delete(key),
      },
      connection,
      () => (clock += 1000),
      () => id(sequence++),
    );
  let resources = open();
  await resources.load(programSpec);
  const changes = () => resources.changes as any;
  const shown = () => changes().data(programSpec.path).programs[0];
  const settle = async () => {
    for (let i = 0; i < 3; i++) await changes().sync();
  };
  const save = async (field: Field) => {
    const value = `p${++tokens}-${field}`;
    person.set(field, value);
    // What they type over is in front of them.
    FIELDS.forEach((each) => seen.add(read(shown(), each)));
    const waiting = changes()
      .pendingFor(programSpec.path, id(1))
      .some((change: any) => !(change.rejected && change.rejected.attempts >= 5));
    await changes().saveProgram(write(shown(), field, value), {});
    if (!waiting && changes().changedElsewhere) {
      const current = await changes().changedElsewhere(id(1), 2000);
      if (current) {
        changedSentences++;
        FIELDS.forEach((each) => seen.add(read(current, each)));
      }
    }
    await changes().sync();
  };
  const refresh = async () => {
    if (offline) return;
    await changes().mergeRemote(programSpec.path, { programs: [structuredClone(server)] }, changes().revision(programSpec.path));
    FIELDS.forEach((field) => seen.add(read(shown(), field)));
  };
  const actions = [
    ...Array(5).fill('save'),
    'elsewhere', 'elsewhere', 'offline', 'online', 'online', 'refuse', 'accept', 'lose', 'restart',
    'sync', 'sync', 'refresh', 'retry', 'discard', 'stuck', 'stuck',
  ];
  for (let step = 0; step < 4 + random(14); step++) {
    const action = pick(actions);
    trail.push(action);
    if (action === 'save') await save(pick(fields.person));
    else if (action === 'elsewhere') {
      const field = pick(fields.elsewhere);
      const value = `e${++tokens}-${field}`;
      elsewhere.set(field, value);
      server = { ...write(server, field, value), updatedAt: stamp(++version) };
      hold();
    } else if (action === 'offline') offline = true;
    else if (action === 'online') offline = false;
    else if (action === 'refuse') refuse = true;
    else if (action === 'accept') refuse = false;
    else if (action === 'lose') lose = 1 + random(2);
    else if (action === 'restart') {
      resources.changes.cancel();
      resources = open();
      await resources.changes.initialize();
    } else if (action === 'sync') await changes().sync();
    else if (action === 'stuck') {
      // No connection: the last thing typed is typed again, and the upload fails over and over.
      offline = true;
      const last = [...person.keys()].pop();
      if (last) await save(last);
      for (let i = 2 + random(5); i > 0; i--) await changes().sync();
    }
    else if (action === 'refresh') await refresh();
    else {
      const [failed] = changes().failed();
      if (!failed) continue;
      if (action === 'retry') await changes().retryRejected(failed.id);
      else if (random(3) === 0) {
        const op = changes().getSnapshot().operations.find((x: any) => x.id === failed.id);
        FIELDS.forEach((field) => discarded.add(read(op.program, field)));
        await changes().discardRejected(failed.id);
      }
    }
  }
  // The trouble ends, and whatever is still queued goes.
  offline = false;
  refuse = false;
  lose = 0;
  await settle();
  const listed = new Set<string>(
    changes()
      .getSnapshot()
      .operations.flatMap((op: any) => FIELDS.map((field) => read(op.program, field))),
  );
  const lost: string[] = [];
  for (const field of FIELDS) {
    const mine = person.get(field);
    const theirs = elsewhere.get(field);
    const now = read(server, field);
    // Typed, and neither on the server now nor listed. A later change elsewhere may replace it, but
    // only after the server held it.
    if (mine && now !== mine && !listed.has(mine) && !discarded.has(mine) && !(now === theirs && landed.has(mine))) {
      lost.push(`${mine} is gone (server ${now})`);
    }
    if (theirs && now !== theirs && !seen.has(theirs) && !(mine === now && Number(mine.slice(1).split('-')[0]) > Number(theirs.slice(1).split('-')[0]) && seen.has(theirs))) {
      lost.push(`${theirs}, made elsewhere, was overwritten unseen by ${now}`);
    }
  }
  // Set aside as changed elsewhere counts as being told, wherever it is read.
  const refusals = changes()
    .failed()
    .filter((failed: any) => failed.error === PROGRAM_CHANGED_ELSEWHERE).length;
  return {
    lost,
    changedSentences: changedSentences + refusals,
    elsewhere: elsewhere.size,
    trail: trail.join(' '),
  };
}

async function many(count: number, fields: Mine) {
  const bad: string[] = [];
  let lost = 0;
  let unexplained = 0;
  for (let seed = 1; seed <= count; seed++) {
    const result = await run(seed, fields);
    lost += result.lost.length;
    const clash = fields.person.some((field) => fields.elsewhere.includes(field));
    if (result.changedSentences && (!clash || !result.elsewhere)) unexplained++;
    if (result.lost.length && bad.length < 5) bad.push(`seed ${seed}: ${result.lost.join('; ')} [${result.trail}]`);
  }
  return { lost, unexplained, bad };
}

const RUNS = Number(process.env.PROGRAM_ORDER_RUNS ?? 600);

test('changes to different things: nothing is lost and nobody is told it changed elsewhere', async () => {
  const result = await many(RUNS, { person: ['name', 'ex0'], elsewhere: ['ex1', 'ex2'] });
  assert.deepEqual(result, { lost: 0, unexplained: 0, bad: [] });
});

test('changes to the same things: no edit vanishes untold, none made elsewhere is overwritten unseen', async () => {
  const result = await many(RUNS, { person: ['name', 'ex0'], elsewhere: ['name', 'ex0', 'ex1'] });
  assert.deepEqual(result, { lost: 0, unexplained: 0, bad: [] });
});
