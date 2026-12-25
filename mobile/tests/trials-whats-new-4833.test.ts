import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idReadTargets, matchExercises, newsRows, type NewsProgram } from '../src/features/trials/data/whats-new.ts';
import { withExerciseIds } from '../src/features/trials/data/program-exercise-ids.ts';
import type { ReceivedAssignment } from '../src/features/trials/data/trainer-models.ts';

const USER = 'acct-a';
const assignment = (n: number, over: Partial<ReceivedAssignment> = {}): ReceivedAssignment => ({
  assignmentId: `a${n}`,
  programId: `p${n}`,
  name: 'Test 3-day',
  isActive: false,
  assignedAt: `2026-12-0${n}T02:00:00.000Z`,
  trainer: { id: 't1', displayName: 'Sam Test', name: null, avatar: null },
  ...over,
});
type Ex = { exerciseName: string; exerciseId?: string | null };
const program = (id: string, days: number, exercises: Ex[], over: Partial<NewsProgram> = {}): NewsProgram => ({
  id,
  userId: USER,
  name: `Program ${id}`,
  isActive: false,
  schedule: { type: 'weekly', days: Array.from({ length: days }, (_, d) => ({ dayOfWeek: d, sessionId: 's' })) },
  sessions: [{ id: `s-${id}`, name: 'Day', position: 0, exercises }],
  ...over,
});
const withIds = (rows: [string, string][]): Ex[] => rows.map(([exerciseName, exerciseId]) => ({ exerciseName, exerciseId }));

test('a full history: matched by exercise id, the new ones are named and the counts are of the received program', () => {
  const sent = program('p1', 3, withIds([['Test row', 'x1'], ['Test squat', 'x2'], ['Test hip thrust', 'x3'], ['Test face pull', 'x4']]));
  const mine = program('mine', 4, withIds([['Test row', 'x1'], ['Test squat', 'x2'], ['Test curl', 'x9']]), { isActive: true });
  assert.deepEqual(matchExercises(sent, mine), { kind: 'matched', total: 4, already: 2, fresh: ['Test hip thrust', 'Test face pull'] });
  const [row] = newsRows([assignment(1)], [sent, mine], USER);
  assert.equal(row.title, 'From Sam Test, Test 3-day');
  assert.deepEqual(row.lines, ['3 sessions a week against 4 sessions a week in your active program.', '2 of 4 exercises are in your active program already.', 'New to you: Test hip thrust, Test face pull.']);
  assert.equal(row.spoken, `${row.title}. ${row.lines.join(' ')}`);
});

test('two exercises with the same name and different ids are not matched', () => {
  const sent = program('p1', 3, withIds([['Test press', 'a-flat']]));
  const mine = program('mine', 3, withIds([['Test press', 'b-incline']]), { isActive: true });
  assert.deepEqual(matchExercises(sent, mine), { kind: 'matched', total: 1, already: 0, fresh: ['Test press'] });
  // And the same id under two different names is one exercise.
  const renamed = program('mine2', 3, withIds([['Test bench', 'a-flat']]), { isActive: true });
  assert.deepEqual(matchExercises(sent, renamed), { kind: 'matched', total: 1, already: 1, fresh: [] });
});

test('an exercise listed twice in the received program counts once, and a deleted one not at all', () => {
  const gone = { exerciseName: 'Test gone', exerciseId: 'x5', deletedAt: '2026-12-01T00:00:00Z' };
  const sent = program('p1', 3, [...withIds([['Test row', 'x1'], ['Test row again', 'x1']]), gone]);
  const mine = program('mine', 3, withIds([['Test row', 'x1']]), { isActive: true });
  assert.deepEqual(matchExercises(sent, mine), { kind: 'matched', total: 1, already: 1, fresh: [] });
});

test('as the phone reads programs today, no exercise carries an id: the exercise line says so and nothing is matched by name', () => {
  const sent = program('p1', 3, [{ exerciseName: 'Test row' }, { exerciseName: 'Test squat' }]);
  const mine = program('mine', 4, [{ exerciseName: 'Test row' }, { exerciseName: 'Test squat' }], { isActive: true });
  assert.deepEqual(matchExercises(sent, mine), { kind: 'unavailable', total: 2, missing: true });
  const [row] = newsRows([assignment(1)], [sent, mine], USER);
  assert.deepEqual(row.lines, ['3 sessions a week against 4 sessions a week in your active program.', '2 exercises in it. Which are in your active program: not on this phone yet.']);
  assert.doesNotMatch(row.spoken, /already|New to you/);
  // One program with ids and one without is also unavailable, never a partial match.
  assert.equal(matchExercises(program('p', 3, withIds([['Test row', 'x1']])), mine).kind, 'unavailable');
});

test('while the exercise ids are still being read, the line says so and offers no Retry (#4844)', () => {
  const sent = program('p1', 3, [{ exerciseName: 'Test row' }, { exerciseName: 'Test squat' }]);
  const mine = program('mine', 4, [{ exerciseName: 'Test row' }, { exerciseName: 'Test squat' }], { isActive: true });
  const [reading] = newsRows([assignment(1)], [sent, mine], USER, undefined, {}, new Set(['p1']));
  assert.equal(reading.lines[1], '2 exercises in it. Which are in your active program: still reading.');
  assert.equal(reading.matchMissing, false);
  // Once the read has ended without ids, it is the failed-read line again, with its Retry.
  const [failed] = newsRows([assignment(1)], [sent, mine], USER, undefined, {}, new Set());
  assert.match(failed.lines[1], /not on this phone yet/);
  assert.equal(failed.matchMissing, true);
});

test('the oldest program left is the active one, so a sent copy that is the only one says so', () => {
  const sent = program('p1', 3, withIds([['Test row', 'x1']]));
  // #5199: nothing switched on no longer means no active program; the app loads the oldest left.
  const [row] = newsRows([assignment(1)], [sent], USER);
  assert.deepEqual(row.lines, ['3 sessions a week.', 'This is your active program.']);
  const [on] = newsRows([assignment(1)], [{ ...sent, isActive: true }], USER);
  assert.deepEqual(on.lines, ['3 sessions a week.', 'This is your active program.']);
});

test('a program that has not reached the phone says so, and a schedule that is not set is not turned into a number', () => {
  const [gone] = newsRows([assignment(1)], [], USER);
  assert.equal(gone.onPhone, false);
  assert.deepEqual(gone.lines, ['Not on this phone yet.']);
  const loose = program('p1', 3, [], { schedule: null });
  const [row] = newsRows([assignment(1)], [loose, program('mine', 4, [], { isActive: true })], USER);
  assert.match(row.lines[0], /^No days a week set against 4 sessions a week/);
});

test('with the active program deleted, the oldest one left is what the sent one is set beside', () => {
  const sent = program('p1', 3, withIds([['Test row', 'x1']]), { createdAt: '2026-12-01T00:00:00.000Z' });
  const mine = program('mine', 4, withIds([['Test row', 'x1']]), { createdAt: '2026-01-01T00:00:00.000Z' });
  const [row] = newsRows([assignment(1)], [sent, mine], USER);
  assert.equal(row.lines[0], '3 sessions a week against 4 sessions a week in your active program.');
  assert.deepEqual(idReadTargets([assignment(1)], [sent, mine], USER), ['mine', 'p1']);
});

test('no programs received: nothing to list, and another account’s copy is not read as the received one', () => {
  assert.deepEqual(newsRows([], [program('mine', 4, [], { isActive: true })], USER), []);
  const [row] = newsRows([assignment(1)], [program('p1', 3, [], { userId: 'acct-b' })], USER);
  assert.equal(row.onPhone, false);
});

test('newest first, and a long list of new exercises is cut with a count', () => {
  const many = Array.from({ length: 13 }, (_, i): [string, string] => [`Test lift ${i}`, `n${i}`]);
  const sent = program('p2', 3, withIds(many));
  const mine = program('mine', 3, withIds([['Test other', 'z']]), { isActive: true });
  const rows = newsRows([assignment(1), assignment(2)], [program('p1', 3, []), sent, mine], USER);
  assert.deepEqual(rows.map((r) => r.key), ['a2', 'a1']);
  assert.match(rows[0].lines[2], /^New to you: Test lift 0, .*Test lift 9, and 3 more\.$/);
});

// ── #4835: the ids come from /api/trials/program-exercise-ids and are attached by position ──────────────────────────
type Placed = { exerciseName: string; position: number };
const placed = (names: string[]): Placed[] => names.map((exerciseName, position) => ({ exerciseName, position }));
const answer = (...sessions: (string | null)[][]) => ({ sessions: sessions.map((ids, position) => ({ position, exercises: ids.map((exerciseId, i) => ({ position: i, exerciseId })) })) });

test('#4835: ids are attached by session and exercise position, never by name', () => {
  const sent = program('p1', 3, placed(['Test press', 'Test press']));
  const mine = program('mine', 3, placed(['Test press']), { isActive: true });
  // Two exercises that share a name but are different library entries stay two exercises.
  const a = withExerciseIds(sent, answer(['id-flat', 'id-incline']));
  const b = withExerciseIds(mine, answer(['id-incline']));
  assert.deepEqual(matchExercises(a, b), { kind: 'matched', total: 2, already: 1, fresh: ['Test press'] });
  // The same name with a different id is not matched.
  const c = withExerciseIds(mine, answer(['id-other']));
  assert.deepEqual(matchExercises(withExerciseIds(sent, answer(['id-flat', 'id-incline'])), c), { kind: 'matched', total: 2, already: 0, fresh: ['Test press', 'Test press'] });
});

test('#4835: a custom exercise (null id) is known but never matched, even against another custom one', () => {
  const sent = program('p1', 3, placed(['Test own lift', 'Test row']));
  const mine = program('mine', 3, placed(['Test own lift', 'Test row']), { isActive: true });
  const m = matchExercises(withExerciseIds(sent, answer([null, 'x1'])), withExerciseIds(mine, answer([null, 'x1'])));
  assert.deepEqual(m, { kind: 'matched', total: 2, already: 1, fresh: ['Test own lift'] });
});

test('#4835: a session the phone and the server disagree on gets no ids, so the match is unavailable rather than wrong', () => {
  const sent = program('p1', 3, placed(['Test row', 'Test squat']));
  const mine = program('mine', 3, placed(['Test row']), { isActive: true });
  const m = matchExercises(withExerciseIds(sent, answer(['x1'])), withExerciseIds(mine, answer(['x1'])));
  assert.deepEqual(m, { kind: 'unavailable', total: 2, missing: true });
  assert.equal(withExerciseIds(sent, null), sent);
});
