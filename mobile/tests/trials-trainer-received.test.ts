import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { activateProgramAction } from '../src/features/programs/activation.ts';
import { assignedToMeSpec, type ReceivedAssignment } from '../src/features/trials/data/trainer-models.ts';
import { refreshProgramViews } from '../src/features/trials/data/trainer-actions.ts';
import { assignedDay, receivedFrom, receivedProgram } from '../src/features/trials/data/trainer-view.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { sqliteFixture } from './storage-fixture.ts';

const ORIGIN = 'https://example.com';
const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const coach = id(2);

const saved = (n: number, name: string, isActive = false, userId = me): SavedProgram =>
  programSpec.schema.parse({
    programs: [{ id: id(n), userId, name, isActive, sessions: [{ id: id(n + 500), programId: id(n), name: 'Day A', exercises: [] }] }],
  }).programs[0];
const assignment = (n: number, over: Partial<ReceivedAssignment> = {}): ReceivedAssignment => ({
  assignmentId: id(300 + n),
  programId: id(n),
  name: `Plan ${n}`,
  isActive: false,
  assignedAt: '2026-12-11T20:30:00Z',
  trainer: { id: coach, displayName: 'Coach Sam', name: null, avatar: null },
  ...over,
});

function server(userId: string, assigned: ReceivedAssignment[], initial: SavedProgram[]) {
  const state = { programs: initial, assigned, reads: [] as string[] };
  const connection = {
    origin: ORIGIN,
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      state.reads.push(path);
      if (path === '/api/workout-templates') return { programs: state.programs };
      if (path === '/api/trainer/assigned-to-me') return { assignments: state.assigned };
      return {};
    },
    post: async () => ({}),
    put: async () => ({}),
  } as unknown as AccountConnection;
  return { state, connection };
}

test('a program sent while the phone holds its list shows after the screen’s refresh, and not before', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, me);
  const s = server(me, [], [saved(10, 'Own plan', true)]);
  const resources = new WorkoutResources(storage, s.connection);
  t.after(() => resources.cancel());
  await resources.load(programSpec);
  assert.deepEqual(resources.state(programSpec).data!.programs.map((p) => p.name), ['Own plan']);

  // A trainer assigns: the server now holds a second row for this account.
  s.state.programs = [saved(10, 'Own plan', true), saved(11, 'Plan 11')];
  s.state.assigned = [assignment(11)];
  await resources.load(programSpec);
  assert.deepEqual(
    resources.state(programSpec).data!.programs.map((p) => p.name),
    ['Own plan'],
    'an ordinary read within the list’s long life shows the held copy: this is why the screen refreshes',
  );

  await refreshProgramViews(resources);
  assert.deepEqual(resources.state(programSpec).data!.programs.map((p) => p.name), ['Own plan', 'Plan 11']);
  assert.deepEqual(resources.state(assignedToMeSpec).data!.assignments.map((a) => a.name), ['Plan 11']);
});

test('the screen refreshes the program list on open and on a pull, only while the trial is on', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/features/trials/screens/TrainingOthersTrialScreen.tsx'), 'utf8');
  assert.match(source, /useEffect\(\(\) => \{\s*if \(on && resources\) void refreshProgramViews\(resources\);\s*\}, \[on, resources\]\)/, 'on open, once on');
  assert.match(source, /onRefresh=\{on \? refreshAll : undefined\}/, 'and on a pull');
  assert.match(source, /const on = gate === 'on'/);
  assert.match(source, /useTrialResource\(assignedToMeSpec, gate\)/, 'the received list is read through the gate');
  assert.match(source, /useTrialResource\(programSpec, gate\)/, 'and so is the program list');
});

test('the received program is found by id among the account’s own programs only', () => {
  const own = saved(11, 'Plan 11');
  const foreign = saved(12, 'Plan 12', false, coach);
  assert.equal(receivedProgram([own, foreign], assignment(11), me)?.id, own.id);
  assert.equal(receivedProgram([own, foreign], assignment(12), me), null, 'a program row of another account is never matched');
  assert.equal(receivedProgram([own], assignment(13), me), null, 'not arrived yet');
  assert.equal(receivedProgram([own], assignment(11), null), null);
  assert.equal(receivedProgram(undefined, assignment(11), me), null);
  // A program made on this phone and not yet uploaded is found by its server id once it is known.
  const local = saved(20, 'Local');
  assert.equal(receivedProgram([local], assignment(11), me, (programId) => (programId === id(11) ? id(20) : programId))?.id, id(20));
});

test('the day it was sent is the account’s local day, and who sent it is named', () => {
  assert.equal(assignedDay('2026-12-11T20:30:00Z', 'Australia/Brisbane'), '2026-12-12');
  assert.equal(assignedDay('2026-12-11T20:30:00Z', 'America/Los_Angeles'), '2026-12-11');
  assert.equal(receivedFrom(assignment(11)), 'Coach Sam');
  assert.equal(receivedFrom(assignment(11, { trainer: { id: null, displayName: null, name: null, avatar: null } })), 'Someone');
});

test('making a received program active is the existing activation: it saves it active, and Undo puts the old one back', async () => {
  const current = saved(10, 'Own plan', true);
  const received = saved(11, 'Plan 11');
  const calls: SavedProgram[] = [];
  const action = activateProgramAction([current, received], received, async (item) => void calls.push(item));
  assert.equal(action.label, 'Plan 11 is now active');
  await action.apply();
  assert.equal(calls[0].id, received.id);
  assert.equal(calls[0].isActive, true);
  await action.revert();
  assert.equal(calls[1].id, current.id);
  assert.equal(calls[1].isActive, true);
  const source = readFileSync(join(import.meta.dirname, '../src/features/trials/components/TrainerReceived.tsx'), 'utf8');
  assert.match(source, /activateProgramAction\(programs \?\? \[\]/, 'the trial uses the app’s own activation');
  assert.doesNotMatch(source, /\.write\(|connection\.(post|put|patch)/, 'and writes nothing of its own');
});

test('another account sees none of the programs a trainer sent', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const base = await createLocalStorage(db.database);
  const one = server(me, [assignment(11)], [saved(11, 'Plan 11')]);
  const resourcesOne = new WorkoutResources(base.account(ORIGIN, me), one.connection);
  t.after(() => resourcesOne.cancel());
  await resourcesOne.load(assignedToMeSpec);
  assert.equal(resourcesOne.state(assignedToMeSpec).data!.assignments.length, 1);

  // The same phone, signed in as someone else: its own scope and its own answers.
  const other = id(9);
  const two = server(other, [], []);
  const resourcesTwo = new WorkoutResources(base.account(ORIGIN, other), two.connection);
  t.after(() => resourcesTwo.cancel());
  assert.equal(resourcesTwo.state(assignedToMeSpec).data, null, 'nothing shown before it reads');
  await resourcesTwo.load(assignedToMeSpec);
  assert.deepEqual(resourcesTwo.state(assignedToMeSpec).data!.assignments, []);
  assert.equal(receivedProgram([saved(11, 'Plan 11')], assignment(11), other), null, 'and the first account’s program is not theirs');
});
