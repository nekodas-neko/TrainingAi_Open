// #4736: program and injury saves follow the one Retry rule (core/sync/retry-rule.ts). A change the
// server refused and set aside is never sent again once a newer change to the same row is live or
// accepted: the older value would land over the newer one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import {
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
  const state = { online: false, injury: null as null | { resolved: boolean }, sent: [] as string[] };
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
        // The server's own rules: a save clears resolvedDate, a resolve sets it.
        if (p.resolvedDate !== undefined) state.injury = { resolved: true };
        else if (!p.deleted) state.injury = { resolved: false };
        return { processed: 1, errors: [] };
      }
      const program = (body as { program: Record<string, unknown> }).program;
      if (String(program.name).startsWith('Refused')) throw new ApiError(422, undefined, undefined, path, true);
      const value = { ...program, id: program.id ?? id(900), userId: 'one' };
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
const injuryBody = { muscleName: 'calf', severity: 'mild' as const, notes: null, startedDate: '2026-10-11' };
async function setAside(store: TrainingStore, state: { online: boolean }) {
  state.online = true;
  for (let n = 0; n < MAX_MUTATION_ATTEMPTS + 1 && !store.failed().length; n++) await store.sync();
  assert.equal(store.failed().length, 1, "the change is set aside");
}

test('an older injury save set aside is dropped when a newer resolve is accepted; the server stays resolved (#4736)', async () => {
  const f = rig((m) => m.payload.id === id(60) && m.payload.resolvedDate === undefined);
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  await f.store.changeInjury(id(60), '2026-10-12');
  await f.store.sync();
  assert.deepEqual(f.state.injury, { resolved: true });
  assert.equal(f.store.failed().length, 0, 'the older save no longer waits in Sync health');
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older injury change was replaced by a newer entry/);
  const before = f.state.sent.length;
  await f.store.retryRejected(older);
  assert.equal(f.state.sent.length, before, 'Retry has nothing left to send');
  assert.deepEqual(f.state.injury, { resolved: true }, 'the server ends on the newer value');
});

test('Retry drops a set-aside injury save while a newer change to it is queued (#4736)', async () => {
  const f = rig((m) => m.payload.id === id(60) && m.payload.resolvedDate === undefined);
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
  await setAside(f.store, f.state);
  const older = f.store.failed()[0].id;
  f.state.online = false;
  await f.store.changeInjury(id(60), '2026-10-12');
  const before = f.state.sent.length;
  await f.store.retryRejected(older);
  assert.equal(f.store.failed().length, 0);
  assert.match((f.store.getSnapshot().setAside ?? []).join(), /older injury change was replaced/);
  f.state.online = true;
  await f.store.sync();
  assert.ok(!f.state.sent.slice(before).includes(older), 'the older save is not sent again');
  assert.deepEqual(f.state.injury, { resolved: true });
});

test('a set-aside change for one injury is kept when another injury is changed (#4736)', async () => {
  const f = rig((m) => m.payload.id === id(60) && m.payload.resolvedDate === undefined);
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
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
  const kinds = ['program_save', 'program_delete', 'program_restore', 'injury_save', 'injury_resolve', 'injury_delete'];
  assert.deepEqual(Object.keys(ROW_KEYS).sort(), [...kinds].sort());
  const sample = (kind: string, n: number) => ({ id: id(n), targetId: id(7), kind }) as unknown as TrainingCommand;
  for (const [n, kind] of kinds.entries()) {
    const key = ROW_KEYS[kind as TrainingCommand['kind']](sample(kind, n + 1), (value) => value);
    assert.ok(key && key.includes(id(7)), `${kind} names its row`);
  }
  // Every kind of one family is one row; another id, or the other family, is another row.
  assert.equal(rowKeyOf(sample('program_save', 1)), rowKeyOf(sample('program_delete', 2)));
  assert.equal(rowKeyOf(sample('injury_save', 1)), rowKeyOf(sample('injury_resolve', 2)));
  assert.notEqual(rowKeyOf(sample('program_save', 1)), rowKeyOf(sample('injury_save', 2)));
  // A local program id and the server id it was confirmed as are one row.
  assert.equal(
    rowKeyOf(sample('program_save', 1), { [id(7)]: id(8) }),
    rowKeyOf({ ...sample('program_save', 2), targetId: id(8) } as TrainingCommand),
  );
});

test('a Training notice can be dismissed and stays dismissed (#4736)', async () => {
  const f = rig((m) => m.payload.id === id(60) && m.payload.resolvedDate === undefined);
  await f.store.initialize();
  await f.store.saveInjury(injuryBody, id(60));
  await setAside(f.store, f.state);
  await f.store.changeInjury(id(60), '2026-10-12');
  await f.store.sync();
  assert.ok(f.store.getSnapshot().setAside?.length, 'the notice shows');
  await f.store.acknowledgeSetAside();
  assert.equal(f.store.getSnapshot().setAside, undefined);
  await f.store.saveInjury({ ...injuryBody, muscleName: 'chest' }, id(62));
  await f.store.sync();
  assert.equal(f.store.getSnapshot().setAside, undefined, 'a later save does not bring it back');
  const saved = JSON.parse((await f.storage.get('training-changes.v1')) ?? '{}');
  assert.equal('setAside' in saved, false, 'and the saved frame carries none');
});

