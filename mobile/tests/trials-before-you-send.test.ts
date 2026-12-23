import assert from 'node:assert/strict';
import test from 'node:test';
import { ASSIGN_LIMITS } from '@trainingai/shared/validation/trainer';
import { NOTHING_DROPPED_LINE, SWITCHED_OFF_LINE, sendCheck } from '../src/features/trials/data/before-you-send.ts';

// #4840 Before you send: what the assign route will change or drop, from one of your own programs. Made-up programs throughout.
type Program = Parameters<typeof sendCheck>[0];
const ex = (name: string, over: Record<string, unknown> = {}) => ({ exerciseName: name, muscleGroups: ['quads'], exerciseRole: 'primary', ...over });
const session = (name: string, exercises: unknown[], timeBudgetMinutes: number | null = 60) => ({ name, exercises, timeBudgetMinutes });
const program = (...sessions: unknown[]) => ({ name: 'Test block', sessions }) as unknown as Program;

// A full history: an unknown label, an empty session, exercises with no role, sessions with no time budget.
const FULL = program(
  session('Day A', [ex('Squat'), ex('Bench', { muscleGroups: ['chest', 'Full Body'], exerciseRole: 'secondary' })]),
  session('Day B', [ex('Row', { muscleGroups: ['Cardio'], exerciseRole: undefined }), ex('Curl', { muscleGroups: ['biceps'], exerciseRole: undefined })], null),
  session('Day C', [], 0),
);
// A short one: one session, everything the route keeps as it is.
const SHORT = program(session('Only day', [ex('Deadlift', { muscleGroups: ['hamstrings', 'glutes'] })], 45));

test('an unknown muscle label is listed as dropped, once, with the exercises it is on', () => {
  const check = sendCheck(FULL);
  assert.deepEqual(check.droppedLabels, ['Full Body', 'Cardio']);
  assert.ok(check.lines.includes('2 exercises have muscle labels the app does not know (‘Full Body’, ‘Cardio’), dropped on send.'));
  assert.equal(check.lines.includes(NOTHING_DROPPED_LINE), false);
});

test('labels the app does know are kept even in another case or with spaces, and are never listed', () => {
  const check = sendCheck(program(session('A', [ex('Fly', { muscleGroups: [' Chest ', 'PECS', 'Rear Delts'] })])));
  assert.deepEqual(check.droppedLabels, ['Rear Delts']);
  assert.ok(check.lines.includes('1 exercise has muscle labels the app does not know (‘Rear Delts’), dropped on send.'));
});

test('a session with no exercises is listed', () => {
  assert.ok(sendCheck(FULL).lines.includes('1 session has no exercises.'));
  assert.equal(sendCheck(SHORT).lines.some((line) => /no exercises/.test(line)), false);
});

test('exercises with no role are counted, and so are sessions with no time budget (none and 0 both mean no budget)', () => {
  const lines = sendCheck(FULL).lines;
  assert.ok(lines.includes('2 exercises have no role.'));
  assert.ok(lines.includes('2 sessions have no time budget.'));
});

test('a program within every limit says nothing is dropped, and that it arrives switched off', () => {
  assert.deepEqual(sendCheck(SHORT).lines, [NOTHING_DROPPED_LINE, SWITCHED_OFF_LINE]);
});

test('a program over the session ceiling lists it, with the route’s own number', () => {
  const many = program(...Array.from({ length: ASSIGN_LIMITS.maxSessions + 1 }, (_, i) => session(`Day ${i}`, [ex('Squat')])));
  const lines = sendCheck(many).lines;
  assert.ok(lines.includes(`It has ${ASSIGN_LIMITS.maxSessions + 1} sessions; the most one program can send is ${ASSIGN_LIMITS.maxSessions}, so the whole send would be refused.`));
  assert.equal(lines.includes(NOTHING_DROPPED_LINE), false, 'it is not said to be fine');
  const exactly = program(...Array.from({ length: ASSIGN_LIMITS.maxSessions }, (_, i) => session(`Day ${i}`, [ex('Squat')])));
  assert.equal(sendCheck(exactly).lines.some((line) => /the most one program can send/.test(line)), false, 'the ceiling itself is allowed');
});

test('a muscle list over the limit says the whole send would be refused, never "nothing is dropped"', () => {
  const tooMany = Array.from({ length: ASSIGN_LIMITS.maxMuscleLabels + 1 }, () => 'chest');
  const long = 'x'.repeat(ASSIGN_LIMITS.maxMuscleLabelChars + 1);
  for (const muscleGroups of [tooMany, [long]]) {
    const check = sendCheck(program(session('A', [ex('Fly', { muscleGroups })])));
    assert.ok(check.lines.some((line) => /so the whole send would be refused/.test(line)), check.lines.join(' | '));
    assert.equal(check.lines.includes(NOTHING_DROPPED_LINE), false);
    assert.deepEqual(check.droppedLabels, [], 'a refused list does not drop labels one by one');
  }
  const atLimit = Array.from({ length: ASSIGN_LIMITS.maxMuscleLabels }, () => 'chest');
  assert.equal(sendCheck(program(session('A', [ex('Fly', { muscleGroups: atLimit })]))).lines.includes(NOTHING_DROPPED_LINE), true);
});

test('a program the route refuses for any other reason is never called fine (blank name, long name, 8 days, position over 5000)', () => {
  const base = program(session('A', [ex('Squat')]));
  const days = Array.from({ length: 8 }, (_, i) => ({ dayOfWeek: i % 7, sessionId: undefined }));
  const refused: Record<string, Program> = {
    'blank name': { ...base, name: '   ' } as Program,
    'name over 200': { ...base, name: 'n'.repeat(201) } as Program,
    '8 schedule days': { ...base, schedule: { type: 'weekly', days } } as unknown as Program,
    'position over 5000': program({ ...session('A', [ex('Squat')]), position: 5001 }),
    'exercise position over 5000': program(session('A', [ex('Squat', { position: 5001 })])),
  };
  for (const [why, p] of Object.entries(refused)) {
    const lines = sendCheck(p).lines;
    assert.equal(lines.includes(NOTHING_DROPPED_LINE), false, `${why}: not called fine`);
    assert.ok(lines.some((line) => /whole send would be refused/.test(line)), `${why}: ${lines.join(' | ')}`);
  }
});

test('every case the route refuses says "the whole send would be refused" and never "nothing is dropped" (all eight)', () => {
  const longName = 'x'.repeat(ASSIGN_LIMITS.maxMuscleLabelChars + 1);
  const cases: Record<string, Program> = {
    'muscle list too long': program(session('A', [ex('Fly', { muscleGroups: Array.from({ length: ASSIGN_LIMITS.maxMuscleLabels + 1 }, () => 'chest') })])),
    'muscle label too long': program(session('A', [ex('Fly', { muscleGroups: [longName] })])),
    'no sessions': program(),
    'too many sessions': program(...Array.from({ length: ASSIGN_LIMITS.maxSessions + 1 }, (_, i) => session(`Day ${i}`, [ex('Squat')]))),
    'too many exercises': program(session('Big', Array.from({ length: ASSIGN_LIMITS.maxExercisesPerSession + 1 }, () => ex('Squat')))),
    'time budget over the ceiling': program(session('Long', [ex('Squat')], ASSIGN_LIMITS.maxTimeBudgetMinutes + 1)),
    'blank name': { ...program(session('A', [ex('Squat')])), name: '   ' } as Program,
    'position over 5000': program({ ...session('A', [ex('Squat')]), position: 5001 }),
  };
  assert.equal(Object.keys(cases).length, 8);
  for (const [why, p] of Object.entries(cases)) {
    const lines = sendCheck(p).lines;
    assert.equal(lines.includes(NOTHING_DROPPED_LINE), false, `${why}: not called fine`);
    assert.ok(lines.some((line) => /the whole send would be refused/i.test(line)), `${why}: ${lines.join(' | ')}`);
  }
});

test('too many exercises in a session and a program with no sessions are listed, and no advice is given', () => {
  const crowded = program(session('Big', Array.from({ length: ASSIGN_LIMITS.maxExercisesPerSession + 1 }, () => ex('Squat'))));
  assert.ok(sendCheck(crowded).lines.includes(`1 session has more than ${ASSIGN_LIMITS.maxExercisesPerSession} exercises, the most one session can send, so the whole send would be refused.`));
  assert.ok(sendCheck(program()).lines.includes('It has no sessions, so the whole send would be refused.'));
  for (const check of [sendCheck(FULL), sendCheck(crowded), sendCheck(program())]) {
    for (const line of check.lines) assert.doesNotMatch(line, /\b(should|try|consider|fix|add|remove|we suggest)\b/i, line);
  }
});
