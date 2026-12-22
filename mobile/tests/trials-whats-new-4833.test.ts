import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-group-d-stubs.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { matchExercises, newsRows, type NewsProgram } from '../src/features/trials/data/whats-new.ts';
import { withExerciseIds } from '../src/features/trials/data/program-exercise-ids.ts';
import type { ReceivedAssignment } from '../src/features/trials/data/trainer-models.ts';

const stubs = here('./trials-group-d-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/WhatsNewTrialScreen.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../account/AccountProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      '../data/useTrialResource',
      '../components/GroupCard',
      '../components/InlineRetry',
      '../components/TrialOff',
    ],
  },
]);
const { WhatsNewTrialScreen } = await import('../src/features/trials/screens/WhatsNewTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(WhatsNewTrialScreen, { onBack: () => {} })));
  await settle();
};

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

beforeEach(() => reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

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

test('no active program: its own figures and no comparison; the active one being the received one says so', () => {
  const sent = program('p1', 3, withIds([['Test row', 'x1']]));
  const [row] = newsRows([assignment(1)], [sent], USER);
  assert.deepEqual(row.lines, ['3 sessions a week in this program.', 'You have no active program, so there is nothing to set it beside.']);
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

test('rendered: each received program is one labelled card, and the reads are asked through the gate', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, withIds([['Test row', 'x1']])), program('mine', 4, withIds([['Test row', 'x1']]), { isActive: true })] } };
  await render();
  const cards = [...doc().querySelectorAll('[data-ui=GroupCard]')];
  assert.equal(cards.length, 1);
  assert.equal(cards[0].getAttribute('aria-label'), 'From Sam Test, Test 3-day. 3 sessions a week against 4 sessions a week in your active program. 1 of 1 exercise is in your active program already. Nothing in it is new to you.');
  assert.match(text(), /Only you see this; nothing goes back to your trainer/);
  assert.deepEqual([...new Set(control.asked.map((a) => a.path))].sort(), ['/api/trainer/assigned-to-me', '/api/trials/program-exercise-ids', '/api/workout-templates']);
  assert.ok(control.asked.every((a) => a.gate === 'on'));
});

test('rendered: a program not on the phone offers Retry, which asks both reads again', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [] } };
  await render();
  assert.match(text(), /Not on this phone yet/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 2);
});

test('rendered: nothing received reads as nothing sent, not as a failure', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [] } };
  control.reads['/api/workout-templates'] = { data: { programs: [] } };
  await render();
  assert.match(text(), /Nothing sent yet/);
  assert.equal(doc().querySelector('[data-error=true]'), null);
});

test('rendered: a failed read of either list shows the shared failed-read card with Retry, never an empty list', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: null, loading: false, error: 'Network request failed' };
  control.reads['/api/workout-templates'] = { data: { programs: [] } };
  await render();
  assert.match(text(), /Couldn’t load your programs/);
  assert.doesNotMatch(text(), /Nothing sent yet/);
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: null, loading: false, error: 'Network request failed' };
  await render();
  assert.match(text(), /Couldn’t load your programs/);
  assert.doesNotMatch(text(), /Not on this phone yet/, 'a failed programs read is not "not on this phone"');
  await dom.click('Retry');
  assert.equal(control.refreshed, 2);
});

test('off: nothing is shown; the Trial is in the hub and forgets the received list with the last Trial that reads it', async () => {
  control.gate = 'off';
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [] } };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate === 'off'));
  assert.equal(trialById('whats-new')?.screen, 'more-trial-whats-new');
  assert.deepEqual(TRIAL_VIEWS['whats-new'](), [{ path: '/api/trainer/assigned-to-me' }]);
});

// ── #4835: the ids come from /api/trials/program-exercise-ids and are attached by position ──────────────────────────
const IDS = '/api/trials/program-exercise-ids';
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

test('#4835 rendered: the two programs are read through the route and the exercises are matched by id', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, placed(['Test row', 'Test squat', 'Test hip thrust'])), program('mine', 4, placed(['Test rowing', 'Test squat']), { isActive: true })] } };
  control.reads[`${IDS}?programId=p1`] = { data: answer(['x1', 'x2', 'x3']) };
  control.reads[`${IDS}?programId=mine`] = { data: answer(['x1', 'x2']) };
  await render();
  const card = doc().querySelector('[data-ui=GroupCard]')!;
  assert.equal(card.getAttribute('aria-label'), 'From Sam Test, Test 3-day. 3 sessions a week against 4 sessions a week in your active program. 2 of 3 exercises are in your active program already. New to you: Test hip thrust.');
  assert.doesNotMatch(text(), /not on this phone yet/i);
  const asked = control.asked.filter((a) => a.path === IDS).map((a) => a.query?.programId);
  assert.deepEqual([...new Set(asked)].sort(), ['mine', 'p1']);
  assert.ok(control.asked.filter((a) => a.path === IDS).every((a) => a.gate === 'on'));
});

test('#4835 rendered: a failed ids read keeps "not on this phone yet" and Retry reads it again', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, placed(['Test row'])), program('mine', 4, placed(['Test row']), { isActive: true })] } };
  control.reads[`${IDS}?programId=p1`] = { data: answer(['x1']) };
  control.reads[`${IDS}?programId=mine`] = { data: null, loading: false, error: 'Network request failed' };
  await render();
  assert.match(text(), /1 exercise in it\. Which are in your active program: not on this phone yet\./);
  assert.doesNotMatch(doc().querySelector('[data-ui=GroupCard]')!.getAttribute('aria-label')!, /already|New to you/);
  const before = control.refreshed;
  await dom.click('Retry');
  assert.ok(control.refreshed >= before + 3, 'both lists and the ids reads are asked again');
});

test('#4835 rendered: nothing is read through the route while the Trial is off', async () => {
  control.gate = 'off';
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, placed(['Test row'])), program('mine', 4, placed(['Test row']), { isActive: true })] } };
  await render();
  assert.equal(control.asked.filter((a) => a.path === IDS).length, 0);
});

// ── #4846: a program made on the phone and not yet synced carries a local id; the route is asked with the server id ──
test('#4846 rendered: the ids are read under the server id of a phone-local program and still reach its rows', async () => {
  control.localIds = { 'local-mine': 'server-mine' };
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, placed(['Test row', 'Test hip thrust'])), program('local-mine', 4, placed(['Test row']), { isActive: true })] } };
  control.reads[`${IDS}?programId=p1`] = { data: answer(['x1', 'x3']) };
  control.reads[`${IDS}?programId=server-mine`] = { data: answer(['x1']) };
  await render();
  const asked = [...new Set(control.asked.filter((a) => a.path === IDS).map((a) => a.query?.programId))].sort();
  assert.deepEqual(asked, ['p1', 'server-mine']);
  assert.equal(doc().querySelector('[data-ui=GroupCard]')!.getAttribute('aria-label'), 'From Sam Test, Test 3-day. 3 sessions a week against 4 sessions a week in your active program. 1 of 2 exercises are in your active program already. New to you: Test hip thrust.');
});

test('#4874 rendered: the status label is the screen title, and each Retry is named for what it retries; "0 of 1 exercise is"', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('mine', 4, withIds([['Test row', 'x1']]), { isActive: true })] } };
  await render();
  assert.equal(doc().querySelector('main')!.getAttribute('data-title'), 'What’s new in the program I was sent');
  assert.equal(doc().querySelector('[data-status]')!.getAttribute('data-status'), 'What’s new in the program I was sent');
  const named = [...doc().querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
  assert.ok(named.every((label) => label && /^Retry .+/.test(label)), `every Retry has a name: ${named.join(' | ')}`);
});

test('#4874: a program with one exercise, none of it in your active program, says "0 of 1 exercise is"', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', 3, withIds([['Test row', 'x1']])), program('mine', 4, withIds([['Test squat', 'x2']]), { isActive: true })] } };
  await render();
  assert.match(doc().querySelector('[data-ui=GroupCard]')!.getAttribute('aria-label')!, /0 of 1 exercise is in your active program already\./);
});
