import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { AssignProgramBodySchema } from '@trainingai/shared/validation/trainer';
import { programSpec, type SavedProgram } from '../src/features/workouts/data/models.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { assignBodyFor, assignable, ownPrograms, reviewLines, sessionLines, NOT_SENT } from '../src/features/programs/send/assign-program.ts';
import { TrainerActions, TrainerRefusal, withRefusalText } from '../src/features/trials/data/trainer-actions.ts';
import type { TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const trainee = id(2);
const styleA = id(50);
const styleB = id(51);

function program(extra: Record<string, unknown> = {}): SavedProgram {
  const sessions = [
    {
      id: id(10),
      programId: id(9),
      name: 'Day A',
      position: 0,
      icon: 'dumbbell',
      timeBudgetMinutes: 60,
      exercises: [
        { id: id(20), sessionId: id(10), exerciseName: 'Squat', styleId: styleA, muscleGroups: ['quads'], position: 0, exerciseRole: 'primary', supersetGroup: null },
        { id: id(21), sessionId: id(10), exerciseName: 'Leg curl', styleId: styleB, muscleGroups: ['hamstrings'], position: 1, exerciseRole: 'accessory', supersetGroup: 1 },
      ],
    },
    {
      id: id(11),
      programId: id(9),
      name: 'Day B',
      position: 1,
      timeBudgetMinutes: 45,
      exercises: [{ id: id(22), sessionId: id(11), exerciseName: 'Bench press', styleId: styleA, position: 0, exerciseRole: 'primary' }],
    },
  ];
  return programSpec.schema.parse({
    programs: [
      {
        id: id(9),
        userId: me,
        name: 'Base block',
        isActive: true,
        sessions,
        schedule: {
          id: id(30),
          programId: id(9),
          type: 'weekly',
          restAfterN: null,
          days: [
            { dayOfWeek: 1, sessionId: id(10) },
            { dayOfWeek: 3, sessionId: id(11) },
            { dayOfWeek: 5, sessionId: null },
            { dayOfWeek: 6, sessionId: id(99) },
          ],
          reminderEnabled: true,
          reminderTime: '07:00',
        },
        phaseMode: 'automatic',
        phaseSetId: id(40),
        startedAt: '2026-11-01',
        earlyDeloadWeekStart: '2026-11-20',
        autoApplyPrescriptions: true,
        trainingGoal: 'hypertrophy',
        totalWeeks: 8,
        sessionsPerCycle: 2,
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z',
        ...extra,
      },
    ],
  }).programs[0];
}

test('the body validates against the server schema and carries no id but the trainer’s own style ids', () => {
  const body = assignBodyFor(program());
  const parsed = AssignProgramBodySchema.safeParse(body);
  assert.ok(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues));
  const text = JSON.stringify(body);
  const uuids = new Set(text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []);
  assert.deepEqual([...uuids].sort(), [styleA, styleB].sort(), 'only the two style ids appear');
  assert.doesNotMatch(text, /"(id|programId|sessionId|userId|phaseSetId)"/);
  for (const key of ['isActive', 'phaseMode', 'startedAt', 'earlyDeloadWeekStart', 'autoApplyPrescriptions', 'reminderEnabled', 'reminderTime', 'createdAt']) {
    assert.ok(!text.includes(`"${key}"`), `${key} is not sent`);
  }
});

test('the schedule names sessions by position, and a day with no session or an unknown one has none', () => {
  const body = assignBodyFor(program());
  assert.deepEqual(body.program.schedule?.days, [
    { dayOfWeek: 1, sessionIndex: 0 },
    { dayOfWeek: 3, sessionIndex: 1 },
    { dayOfWeek: 5, sessionIndex: null },
    { dayOfWeek: 6, sessionIndex: null },
  ]);
  assert.equal(body.program.sessions[0].exercises[1].supersetGroup, 1);
  assert.equal(body.program.trainingGoal, 'hypertrophy');
  assert.equal(body.program.totalWeeks, 8);
});

test('a program the server could not take is not offered, with the reason in plain words', () => {
  const none = assignable(program({ sessions: [] }));
  assert.deepEqual(none, { ok: false, reason: 'It has no sessions yet.' });
  const local = program();
  local.sessions[0].exercises![0].styleId = 'local-style-1';
  const unsaved = assignable(local);
  assert.equal(unsaved.ok, false);
  assert.match(!unsaved.ok ? unsaved.reason : '', /progression set that has not been saved yet/);
  const long = program();
  long.name = 'x'.repeat(300);
  assert.equal(assignable(long).ok, false);
  assert.equal(assignable(program()).ok, true);
});

test('a muscle label the app does not know is dropped, not refused', () => {
  const p = program();
  p.sessions[0].exercises![0].muscleGroups = ['Chest', 'Full Body'];
  const r = assignable(p);
  assert.ok(r.ok);
  assert.deepEqual(r.body.program.sessions[0].exercises[0].muscleGroups, ['Chest']);
});

test('only the signed-in account’s own programs are offered', () => {
  const mine = program();
  const theirs = { ...program(), id: id(77), userId: trainee };
  assert.deepEqual(ownPrograms([mine, theirs], me).map((p) => p.id), [mine.id]);
  assert.deepEqual(ownPrograms([mine], null), []);
  assert.deepEqual(ownPrograms(undefined, me), []);
});

test('a program a trainer sent is not offered to pass on as your own', () => {
  const mine = program();
  const sent = { ...program(), id: id(78), name: 'From my coach' };
  assert.deepEqual(ownPrograms([mine, sent], me, [id(78)]).map((p) => p.id), [mine.id]);
});

test('the review says what is sent and what is not', () => {
  const ready = assignable(program());
  assert.ok(ready.ok);
  const lines = reviewLines(ready.body, 'Jo');
  assert.deepEqual(lines, ['2 sessions and 3 exercises', '2 progression sets, copied into Jo’s account', 'A weekly schedule']);
  assert.deepEqual(sessionLines(ready.body)[0], { name: 'Day A', exercises: 'Squat, Leg curl' });
  assert.match(NOT_SENT, /arrives switched off/);
  assert.match(NOT_SENT, /phases, reminders, start dates/);
});

const accepted = (overrides: Partial<TrainerRelationshipRow> = {}): TrainerRelationshipRow => ({
  id: id(100),
  trainerId: me,
  traineeId: trainee,
  status: 'accepted',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  otherUser: { id: trainee, displayName: 'Jo', name: null, avatar: null },
  ...overrides,
});

function fixture() {
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
  };
  const state = { fail: null as unknown, posts: [] as { path: string; body: unknown }[], hold: null as Promise<void> | null };
  const connection = {
    origin: 'https://example.com',
    userId: me,
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async (path: string, body: unknown) => {
      state.posts.push({ path, body });
      if (state.hold) await state.hold;
      if (state.fail) throw state.fail;
      return { ok: true, assignmentId: id(200), program: { id: id(201), userId: trainee, name: 'Base block' } };
    },
  } as unknown as AccountConnection;
  const resources = new WorkoutResources(storage, connection);
  return { state, resources, actions: new TrainerActions(resources) };
}
const refused = (status: number, message: string) => new ApiError(status, undefined, undefined, undefined, true, message);

test('assign posts the body to this trainee’s route and answers with the assignment', async () => {
  const f = fixture();
  const ready = assignable(program());
  assert.ok(ready.ok);
  const answer = await f.actions.assign(accepted(), ready.body);
  assert.equal(answer.assignmentId, id(200));
  assert.deepEqual(f.state.posts, [{ path: `/api/trainer/trainees/${trainee}/programs`, body: ready.body }]);
  assert.ok(AssignProgramBodySchema.safeParse(f.state.posts[0].body).success, 'what left the phone is what the server schema accepts');
});

test('assign is refused on the phone for anyone who has not accepted, and nothing is sent', async () => {
  const f = fixture();
  const ready = assignable(program());
  assert.ok(ready.ok);
  for (const row of [accepted({ status: 'pending' }), accepted({ status: 'revoked' }), accepted({ trainerId: trainee, traineeId: me }), accepted({ traineeId: null })]) {
    await assert.rejects(f.actions.assign(row, ready.body), TrainerRefusal);
  }
  await assert.rejects(f.actions.assign(accepted(), { program: { ...ready.body.program, sessions: [] } }), /can’t be sent as it is built/);
  assert.deepEqual(f.state.posts, []);
});

test('each refusal of an assign says why in plain words and says nothing was sent', async () => {
  const cases: [ApiError, RegExp][] = [
    [refused(403, 'Forbidden'), /hasn’t accepted you as their trainer.*Nothing was sent/],
    [refused(409, 'A program named "Base block" already exists'), /already have a program with that name.*Nothing was sent/],
    [refused(400, 'Invalid styleId'), /progression set.*couldn’t be used.*Nothing was sent/],
    // #4622 review: the other 409 the route gives is not a duplicate name.
    [refused(409, 'Could not copy that progression style'), /couldn’t take this program as built.*Nothing was sent/],
    [refused(400, 'Invalid body'), /couldn’t take this program as built.*Nothing was sent/],
    [refused(413, 'Request too large'), /too big to send/],
    [refused(429, 'Too many requests'), /Too many tries/],
  ];
  const ready = assignable(program());
  assert.ok(ready.ok);
  for (const [failure, words] of cases) {
    const f = fixture();
    f.state.fail = failure;
    await assert.rejects(withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)), words);
    // Nothing on the phone changed: no saved list was touched by the attempt.
    assert.equal(f.resources.state(programSpec).data, null);
  }
});

test('a lost answer never says nothing was sent', async () => {
  const ready = assignable(program());
  assert.ok(ready.ok);
  for (const failure of [new Error('socket hang up'), new TypeError('Network request failed'), refused(502, 'Bad gateway'), refused(500, 'Could not assign that program')]) {
    const f = fixture();
    f.state.fail = failure;
    const err = await withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)).catch((e: Error) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /Couldn’t confirm the program was sent.*may have arrived/);
    assert.doesNotMatch(err.message, /Nothing was sent|Nothing was changed/);
  }
});

test('after a send with no answer, "already exists" is said to be that send, not a clash to rename', async () => {
  const f = fixture();
  const ready = assignable(program());
  assert.ok(ready.ok);
  f.state.fail = new Error('socket hang up');
  await assert.rejects(f.actions.assign(accepted(), ready.body));
  f.state.fail = refused(409, 'A program named "Base block" already exists. Use a different name.');
  await assert.rejects(withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)), /earlier send looks to have gone through.*Nothing new was sent/);
  // Once said, a later clash is a plain clash again.
  await assert.rejects(withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)), /already have a program with that name.*Rename/);
});

test('a send refused on the phone before it left does not make a later clash look like that send', async () => {
  const f = fixture();
  const ready = assignable(program());
  assert.ok(ready.ok);
  f.state.fail = new Error('Sign in before contacting TrainingAi.');
  await assert.rejects(withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)), /signed out.*Nothing was changed/);
  f.state.fail = refused(409, 'A program named "Base block" already exists. Use a different name.');
  await assert.rejects(withRefusalText('assign', () => f.actions.assign(accepted(), ready.body)), /already have a program with that name.*Rename/);
});

test('a second press while one is being sent is refused, so a program is not sent twice', async () => {
  const f = fixture();
  let release!: () => void;
  f.state.hold = new Promise<void>((resolve) => (release = resolve));
  const ready = assignable(program());
  assert.ok(ready.ok);
  const first = f.actions.assign(accepted(), ready.body);
  await assert.rejects(f.actions.assign(accepted(), ready.body), /still being sent/);
  release();
  await first;
  assert.equal(f.state.posts.length, 1);
});

test('building a program calls no model', () => {
  const dir = join(import.meta.dirname, '../src/features/trials');
  const files = [
    '../programs/send/assign-program.ts',
    '../programs/send/SendParts.tsx',
    'data/trainer-actions.ts',
    'components/SendProgram.tsx',
    ...readdirSync(join(dir, 'screens')).filter((name) => name.startsWith('TrainingOthers')).map((name) => `screens/${name}`),
  ];
  for (const file of files) {
    const source = readFileSync(join(dir, file), 'utf8');
    assert.doesNotMatch(source, /\/api\/(coach|ai|workout-builder|chat)|generateObject|streamText|@ai-sdk/, `${file} makes no model call`);
  }
});
