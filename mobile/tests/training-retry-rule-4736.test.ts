// #4736: program and injury saves follow the one Retry rule (core/sync/retry-rule.ts). A change the
// server refused and set aside is never sent again once a newer change to the same row is live or
// accepted: the older value would land over the newer one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import {
  commandSchema,
  ROW_KEYS,
  rowKeyOf,
  TrainingStore,
  type TrainingCommand,
} from '../src/features/workouts/data/TrainingStore.ts';
import { programSpec } from '../src/features/workouts/data/models.ts';

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory() {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
}
type Pushed = { id: string; payload: Record<string, unknown> };
// A server with one injury row and one program list. `refuse` names pushes it answers with an error.
function rig(refuse: (mutation: Pushed) => boolean = () => false) {
  const state = { online: false, allowRefused: false, injury: null as null | { resolved: boolean; notes: unknown }, sent: [] as string[] };
  const programs = new Map<string, Record<string, unknown>>();
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      if (!state.online) throw new Error('offline');
      return path === programSpec.path ? { programs: [...programs.values()] } : [];
    },
    post: async (path: string, body: unknown) => {
      if (!state.online) throw new Error('offline');
      if (path === '/api/sync/push') {
        const mutation = (body as { mutations: (Pushed & { domain: string; date: string })[] }).mutations[0];
        state.sent.push(mutation.id);
        if (refuse(mutation)) {
          return {
            processed: 0,
            errors: [{ id: mutation.id, domain: mutation.domain, date: mutation.date, error: 'Invalid injury' }],
          };
        }
        const p = mutation.payload;
        // The server's own rules (adapter pushMutations, injuries): a save upserts the whole row and
        // clears resolvedDate, a resolve writes only resolvedDate and is refused for a missing row.
        if (p.deleted) state.injury = null;
        else if (p.resolvedDate !== undefined) {
          if (!state.injury) {
            return {
              processed: 0,
              errors: [
                { id: mutation.id, domain: mutation.domain, date: mutation.date, error: 'injuries: unknown or non-owned injury' },
              ],
            };
          }
          state.injury = { ...state.injury, resolved: true };
        } else state.injury = { resolved: false, notes: p.notes };
        return { processed: 1, errors: [] };
      }
      const program = (body as { program: Record<string, unknown> }).program;
      if (!state.allowRefused && String(program.name).startsWith('Refused')) throw new ApiError(422, undefined, undefined, path, true);
      const value: Record<string, unknown> = { ...program, id: program.id ?? id(900 + programs.size), userId: 'one' };
      // Server rule (saveProgram, lib/data/postgres/slices/programs.ts): an active save switches every other program off.
      if (value.isActive) for (const [key, other] of programs) programs.set(key, { ...other, isActive: false });
      programs.set(String(value.id), value);
      state.sent.push(`program:${String(program.name)}`);
      return { ok: true, program: value };
    },
    delete: async (_path: string, body: unknown) => {
      programs.delete((body as { id: string }).id);
      return { ok: true };
    },
  } as unknown as AccountConnection;
  let seq = 100;
  const storage = memory();
  const store = new TrainingStore(storage, connection, () => id(seq++), () => {});
  return { state, programs, store, storage };
}
const bad = (m: Pushed) => m.payload.id === id(60) && m.payload.notes === 'bad';
const injuryBody = { muscleName: 'calf', severity: 'mild' as const, notes: null, startedDate: '2026-10-11' };
async function setAside(store: TrainingStore, state: { online: boolean }) {
  state.online = true;
  for (let n = 0; n < MAX_MUTATION_ATTEMPTS + 1 && !store.failed().length; n++) await store.sync();
  assert.equal(store.failed().length, 1, "the change is set aside");
}

test('an older injury save set aside is dropped when a newer delete is accepted (#4736)', async () => {
  const f = rig(bad);
  await f.store.initialize();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  await f.store.changeInjury(id(60));
  await f.store.sync();
  assert.equal(f.state.injury, null);
  assert.equal(f.store.failed().length, 0, 'the older save no longer waits in Sync health');
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older injury change was replaced by a newer entry/);
  const before = f.state.sent.length;
  await f.store.retryRejected(older);
  assert.equal(f.state.sent.length, before, 'Retry has nothing left to send');
});

test('Retry drops a set-aside injury save while a newer delete of it is queued (#4736)', async () => {
  const f = rig(bad);
  await f.store.initialize();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  f.state.online = false;
  await f.store.changeInjury(id(60));
  const before = f.state.sent.length;
  await f.store.retryRejected(older);
  assert.equal(f.store.failed().length, 0);
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older injury change was replaced/);
  f.state.online = true;
  await f.store.sync();
  assert.ok(!f.state.sent.slice(before).includes(older), 'the older save is not sent again');
  assert.equal(f.state.injury, null);
});

test('a notes edit set aside is not lost to a newer resolve: Retry sends it and the injury stays resolved (#4736)', async () => {
  let refusing = true;
  const f = rig((m) => refusing && bad(m));
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
  f.state.online = true;
  await f.store.sync();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  const edit = f.store.failed()[0].id;
  await f.store.changeInjury(id(60), '2026-10-12');
  await f.store.sync();
  assert.equal(f.store.failed().length, 1, 'a resolve does not replace the edit');
  assert.equal(f.store.getSnapshot().setAside, undefined);
  assert.equal(f.store.failed()[0].id, edit);
  refusing = false;
  await f.store.retryRejected(edit);
  assert.equal(f.store.failed().length, 0);
  assert.deepEqual(f.state.injury, { resolved: true, notes: 'bad' }, 'the edit landed and the injury is still resolved');
});

test('a create set aside is sent first and the resolve after it, so nothing is lost (#4736)', async () => {
  let refusing = true;
  const f = rig((m) => refusing && bad(m));
  await f.store.initialize();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  const create = f.store.failed()[0].id;
  await f.store.changeInjury(id(60), '2026-10-12');
  for (let n = 0; n < MAX_MUTATION_ATTEMPTS + 1 && f.store.failed().length < 2; n++) await f.store.sync();
  assert.equal(f.store.failed().length, 2, 'the resolve is refused for a missing injury and set aside too');
  refusing = false;
  await f.store.retryRejected(create);
  assert.deepEqual(f.state.injury, { resolved: false, notes: 'bad' }, 'the create reached the server');
  await f.store.retryRejected(f.store.failed()[0].id);
  assert.deepEqual(f.state.injury, { resolved: true, notes: 'bad' });
  assert.equal(f.store.failed().length, 0);
});

test('a Training notice can be dismissed and stays dismissed (#4736)', async () => {
  const f = rig(bad);
  await f.store.initialize();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  await f.store.changeInjury(id(60));
  await f.store.sync();
  assert.ok(f.store.getSnapshot().setAside?.length, 'the notice shows');
  await f.store.acknowledgeSetAside();
  assert.equal(f.store.getSnapshot().setAside, undefined);
  await f.store.saveInjury({ ...injuryBody, notes: 'again' }, id(62));
  await f.store.sync();
  assert.equal(f.store.getSnapshot().setAside, undefined, 'a later save does not bring it back');
  const saved = JSON.parse((await f.storage.get('training-changes.v1')) ?? '{}');
  assert.equal('setAside' in saved, false, 'and the saved frame carries none');
});

test('a set-aside change for one injury is kept when another injury is changed (#4736)', async () => {
  const f = rig(bad);
  await f.store.initialize();
  await f.store.saveInjury({ ...injuryBody, notes: 'bad' }, id(60));
  await setAside(f.store, f.state);
  await f.store.saveInjury({ ...injuryBody, muscleName: 'chest' }, id(61));
  await f.store.sync();
  assert.equal(f.store.failed().length, 1, 'the other injury does not drop it');
  assert.equal(f.store.getSnapshot().setAside, undefined);
});

test('a program save set aside is not sent again after its delete was accepted (#4736)', async () => {
  const f = rig();
  await f.store.initialize();
  const target = await f.store.saveProgram({
    name: 'Refused plan',
    isActive: false,
    phaseMode: 'manual',
    sessions: [
      { id: id(50), name: 'Upper', position: 0, exercises: [{ id: id(51), exerciseName: 'Bench press', position: 0 }] },
    ],
  });
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  await f.store.deleteProgram(target);
  await f.store.sync();
  assert.equal(f.store.failed().length, 0, 'the delete replaces the refused save');
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older program change was replaced/);
  await f.store.retryRejected(older);
  assert.equal(f.programs.size, 0, 'the deleted program does not come back');
});

test('every program and injury change kind has a row key, and a sample change yields a real one (#4736)', () => {
  const kinds = commandSchema.options.map((option) => option.shape.kind.value);
  assert.deepEqual(Object.keys(ROW_KEYS).sort(), [...kinds].sort());
  const sample = (kind: string, n: number) => ({ id: id(n), targetId: id(7), kind }) as unknown as TrainingCommand;
  for (const [n, kind] of kinds.entries()) {
    const key = ROW_KEYS[kind](sample(kind, n + 1), (value) => value);
    assert.ok(key && key.includes(id(7)), `${kind} names its row`);
    assert.ok(rowKeyOf(sample(kind, n + 1)).includes(id(7)), `${kind} is not its own row`);
  }
  assert.equal(rowKeyOf(sample('program_save', 1)), rowKeyOf(sample('program_delete', 2)));
  assert.equal(rowKeyOf(sample('injury_save', 1)), rowKeyOf(sample('injury_delete', 2)));
  // A resolve writes only resolvedDate: it is not the save's row.
  assert.notEqual(rowKeyOf(sample('injury_save', 1)), rowKeyOf(sample('injury_resolve', 2)));
  assert.notEqual(rowKeyOf(sample('program_save', 1)), rowKeyOf(sample('injury_save', 2)));
  // A local program id and the server id it was confirmed as are one row.
  assert.equal(
    rowKeyOf(sample('program_save', 1), { [id(7)]: id(8) }),
    rowKeyOf({ ...sample('program_save', 2), targetId: id(8) } as TrainingCommand),
  );
});

test('an older resolve set aside is dropped when a newer save reopens the injury (#4736)', async () => {
  // A save upserts the whole row with no resolved date, so it replaces what an older resolve wrote.
  const f = rig((m) => m.payload.resolvedDate !== undefined);
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
  f.state.online = true;
  await f.store.sync();
  await f.store.changeInjury(id(60), '2026-10-12');
  await setAside(f.store, f.state);
  const olderResolve = f.store.failed()[0].id;
  await f.store.saveInjury({ ...injuryBody, notes: 'newer' }, id(60));
  await f.store.sync();
  assert.equal(f.store.failed().length, 0, 'the older resolve no longer waits in Sync health');
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older injury change was replaced by a newer entry/);
  const before = f.state.sent.length;
  await f.store.retryRejected(olderResolve);
  assert.equal(f.state.sent.length, before, 'Retry has nothing left to send');
  assert.deepEqual(f.state.injury, { resolved: false, notes: 'newer' }, 'the newer save stands');
});

test('Retry of an older active program save never makes it active over a newer choice (#4748)', async () => {
  const f = rig();
  await f.store.initialize();
  const sessions = [
    { id: id(50), name: 'Upper', position: 0, exercises: [{ id: id(51), exerciseName: 'Bench press', position: 0 }] },
  ];
  const a = await f.store.saveProgram({ name: 'Refused plan A', isActive: true, phaseMode: 'manual', sessions });
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  const b = await f.store.saveProgram({
    name: 'Plan B',
    isActive: true,
    phaseMode: 'manual',
    sessions: [{ id: id(52), name: 'Lower', position: 0, exercises: [{ id: id(53), exerciseName: 'Squat', position: 0 }] }],
  });
  await f.store.sync();
  const serverB = f.store.resolveProgramId(b);
  assert.equal(f.programs.get(serverB)?.isActive, true, 'B is the active program on the server');
  f.state.allowRefused = true;
  await f.store.retryRejected(older);
  await f.store.sync();
  const serverA = f.store.resolveProgramId(a);
  assert.equal(f.programs.get(serverA)?.name, 'Refused plan A', "A's other edits reach the server");
  assert.equal(f.programs.get(serverA)?.isActive, false, 'A is not active again');
  assert.equal(f.programs.get(serverB)?.isActive, true, 'B is still the active program');
});

test('Retry of an older active program save never makes it active over a newer choice after a programs refresh (#4748)', async () => {
  const f = rig();
  await f.store.initialize();
  const sessions = [
    { id: id(50), name: 'Upper', position: 0, exercises: [{ id: id(51), exerciseName: 'Bench press', position: 0 }] },
  ];
  const a = await f.store.saveProgram({ name: 'Refused plan A', isActive: true, phaseMode: 'manual', sessions });
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  const b = await f.store.saveProgram({
    name: 'Plan B',
    isActive: true,
    phaseMode: 'manual',
    sessions: [{ id: id(52), name: 'Lower', position: 0, exercises: [{ id: id(53), exerciseName: 'Squat', position: 0 }] }],
  });
  await f.store.sync();
  const serverB = f.store.resolveProgramId(b);
  assert.equal(f.programs.get(serverB)?.isActive, true, 'B is the active program on the server');
  // A programs read between B's accepted save and Retry: A's set-aside save must not decide which
  // program is active, or Retry would see A as active and switch B off.
  await f.store.mergeRemote(
    programSpec.path,
    { programs: [...f.programs.values()] },
    f.store.revision(programSpec.path),
  );
  assert.equal(
    f.store.getSnapshot().programs?.find((program) => program.id === serverB)?.isActive,
    true,
    'the refresh keeps B active',
  );
  f.state.allowRefused = true;
  await f.store.retryRejected(older);
  await f.store.sync();
  const serverA = f.store.resolveProgramId(a);
  assert.equal(f.programs.get(serverA)?.name, 'Refused plan A', "A's other edits reach the server");
  assert.equal(f.programs.get(serverA)?.isActive, false, 'A is not active again');
  assert.equal(f.programs.get(serverB)?.isActive, true, 'B is still the active program');
});

test('a refresh shows a set-aside active save as inactive while the server has an active program; Retry still makes it active (#4745)', async () => {
  const f = rig();
  await f.store.initialize();
  const sessions = [
    { id: id(50), name: 'Upper', position: 0, exercises: [{ id: id(51), exerciseName: 'Bench press', position: 0 }] },
  ];
  const a = await f.store.saveProgram({ name: 'Refused plan A', isActive: true, phaseMode: 'manual', sessions });
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  // Another device made a different program active; no newer save was made here.
  const localA = f.store.getSnapshot().programs!.find((program) => program.id === a)!;
  const other = { ...localA, id: id(70), name: 'Plan C', isActive: true };
  f.programs.set(id(70), other);
  await f.store.mergeRemote(
    programSpec.path,
    { programs: [other] },
    f.store.revision(programSpec.path),
  );
  const active = () => f.store.getSnapshot().programs?.filter((program) => program.isActive) ?? [];
  assert.deepEqual(active().map((program) => program.id), [id(70)], 'only the server\'s program shows Active');
  f.state.allowRefused = true;
  await f.store.retryRejected(older);
  await f.store.sync();
  assert.equal(f.programs.get(f.store.resolveProgramId(a))?.isActive, true, 'Retry makes A active as asked');
});

test('a refresh shows a refused switch-on as off when the server has no active program (#5083)', async () => {
  const f = rig();
  await f.store.initialize();
  const sessions = [
    { id: id(50), name: 'Upper', position: 0, exercises: [{ id: id(51), exerciseName: 'Bench press', position: 0 }] },
  ];
  f.state.online = true;
  const a = await f.store.saveProgram({ name: 'Plan A', isActive: false, phaseMode: 'manual', sessions });
  await f.store.sync();
  const server = f.store.resolveProgramId(a);
  const local = f.store.getSnapshot().programs!.find((program) => program.id === server)!;
  await f.store.saveProgram({ ...local, name: 'Refused plan A', isActive: true });
  await setAside(f.store, f.state);
  await f.store.mergeRemote(programSpec.path, { programs: [...f.programs.values()] }, f.store.revision(programSpec.path));
  assert.equal(f.store.getSnapshot().programs!.find((program) => program.id === server)!.isActive, false);
});
