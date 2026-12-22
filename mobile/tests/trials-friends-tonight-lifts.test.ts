import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { bestForId, plannedExerciseId, plannedIdsFromRead, tonightLine, tonightRows, tonightSessionSpec, type FriendFigures } from '../src/features/trials/data/tonight-lifts.ts';
import { displayOneRm } from '@trainingai/shared/1rm';
import { friendLiftsSpec } from '../src/features/trials/data/friend-compare.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, friendsSpec } from './fixtures/tonight-lifts-stubs.ts';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SQUAT = UUID(901);
const BENCH = UUID(902);
const OTHER_SQUAT = UUID(903); // a different exercise that happens to share a name with a library one
const library = [
  { id: SQUAT, name: 'Back Squat' },
  { id: BENCH, name: 'Bench Press' },
  { id: UUID(904), name: 'Row' },
  { id: UUID(905), name: 'Row' },
];
const rec = (exerciseId: string | null, kg: number, name = 'x') => ({ exerciseId, exerciseName: name, estimated1rm: kg, achievedAt: '2026-12-01T00:00:00.000Z' });
const friend = (n: number, name: string, lifts: ReturnType<typeof rec>[]): FriendFigures => ({ friendId: UUID(n), name, lifts });

test('your figure and each friend’s are matched on the library id; a friend with no record on it is left out', () => {
  const rows = tonightRows(['Back Squat', 'Bench Press'], library, [rec(SQUAT, 142), rec(BENCH, 95)], [
    friend(1, 'Sam Test', [rec(SQUAT, 160), rec(BENCH, 92)]),
    friend(2, 'Priya Test', [rec(SQUAT, 105)]),
    friend(3, 'Jo Test', []),
  ]);
  assert.deepEqual(rows, [
    { exercise: 'Back Squat', exerciseType: null, mineKg: 142, friends: [{ name: 'Sam Test', kg: 160 }, { name: 'Priya Test', kg: 105 }] },
    { exercise: 'Bench Press', exerciseType: null, mineKg: 95, friends: [{ name: 'Sam Test', kg: 92 }] },
  ]);
  assert.equal(tonightLine(rows[0], 'kg'), 'Back Squat: you 142 kg. Sam Test 160 kg, Priya Test 105 kg.');
});

test('two exercises with the same name and different ids do not match', () => {
  const rows = tonightRows(['Back Squat'], library, [rec(SQUAT, 140, 'Back Squat')], [friend(1, 'Sam Test', [rec(OTHER_SQUAT, 200, 'Back Squat')])]);
  assert.deepEqual(rows, [{ exercise: 'Back Squat', exerciseType: null, mineKg: 140, friends: [] }]);
});

test('a null or missing id never matches, even on the same name', () => {
  const rows = tonightRows(['Back Squat'], library, [rec(SQUAT, 140)], [friend(1, 'Sam Test', [rec(null, 200, 'Back Squat'), { estimated1rm: 190 } as never])]);
  assert.deepEqual(rows[0].friends, []);
  assert.equal(bestForId([rec(null, 200)], SQUAT), null);
});

test('an exercise nobody has a figure for is not a row, and a planned name that is not one library entry has no id', () => {
  assert.deepEqual(tonightRows(['Back Squat'], library, [], []), []);
  assert.equal(plannedExerciseId('Row', library), null, 'two entries share the name: not guessed');
  assert.equal(plannedExerciseId('Unknown lift', library), null);
  assert.equal(plannedExerciseId('  back   squat ', library), SQUAT);
  assert.equal(plannedExerciseId('Back Squat', [{ id: SQUAT, name: 'Back Squat', mergedInto: BENCH }]), null);
});

test('a lift you have no record on still lists the friends’ figures, and the pounds unit is used', () => {
  const rows = tonightRows(['Bench Press'], library, [], [friend(1, 'Sam Test', [rec(BENCH, 100)])]);
  assert.equal(tonightLine(rows[0], 'lb'), 'Bench Press: you no record. Sam Test 220.5 lb.');
});

// #4838: a bodyweight lift is a rep max, as displayOneRm shows it everywhere else, never kilograms.
test('a bodyweight lift reads as a rep max for you and for a friend; a weighted lift keeps its unit', () => {
  const PULL = UUID(906);
  const withTypes = [{ id: PULL, name: 'Pull-up', exerciseType: 'bodyweight' }, { id: BENCH, name: 'Bench Press', exerciseType: 'weighted' }];
  const rows = tonightRows(['Pull-up', 'Bench Press'], withTypes, [rec(PULL, 100), rec(BENCH, 100)], [friend(1, 'Sam Test', [rec(PULL, 110), rec(BENCH, 100)])]);
  const mine = displayOneRm(100, 'bodyweight').text;
  const theirs = displayOneRm(110, 'bodyweight').text;
  assert.match(mine, /^\d+ RM$/);
  for (const unit of ['kg', 'lb'] as const) {
    assert.equal(tonightLine(rows[0], unit), `Pull-up: you ${mine}. Sam Test ${theirs}.`);
    assert.doesNotMatch(tonightLine(rows[0], unit), /kg|lb/);
  }
  assert.equal(tonightLine(rows[1], 'kg'), 'Bench Press: you 100 kg. Sam Test 100 kg.');
  assert.equal(tonightLine(rows[1], 'lb'), 'Bench Press: you 220.5 lb. Sam Test 220.5 lb.', 'pounds still apply to a weighted lift');
});

test('a friend lift without an id (an older server) still parses, and one with a null id parses', () => {
  const schema = friendLiftsSpec(UUID(1)).schema;
  assert.equal(schema.safeParse({ lifts: [{ exerciseName: 'A', estimated1rm: 1, achievedAt: 'x' }] }).success, true);
  assert.equal(schema.safeParse({ lifts: [{ exerciseId: null, exerciseName: 'A', estimated1rm: 1, achievedAt: 'x' }] }).success, true);
  assert.equal(friendLiftsSpec(UUID(1)).cache(), false);
  // It shares the app's next-session entry, so it sets no cache of its own (#4834).
  assert.equal('cache' in tonightSessionSpec, false);
  assert.equal(tonightSessionSpec.path, '/api/next-session');
});

test('it is a Trial in the hub; switching off leaves no saved copy of a friend’s figures', async () => {
  const trial = trialById('friends-tonight-lifts');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-friends-tonight-lifts');
  assert.deepEqual(TRIAL_VIEWS['friends-tonight-lifts'](), []);
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'friends-tonight-lifts', []);
  assert.equal(forgotten.length, 0);
});

// The screen, rendered.
const stubs = here('./tonight-lifts-stubs.ts');
const screenFile = here('../../src/features/trials/screens/FriendsTonightLiftsTrialScreen.tsx');
const dom = await loadDom([
  {
    from: screenFile,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/WorkoutProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../social/data/models',
      '../../workouts/data/models',
      '../../workouts/logging/WorkoutJournalProvider',
      '../components/TrialOff',
      '../data/useTrials',
      '../data/useTrialResource',
    ],
  },
]);
const { FriendsTonightLiftsTrialScreen } = await import('../src/features/trials/screens/FriendsTonightLiftsTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(FriendsTonightLiftsTrialScreen, { onBack: () => {} })));
  await settle();
};

const friendship = (n: number, name: string) => ({ id: UUID(500 + n), status: 'accepted', otherUser: { id: UUID(n), displayName: name, name: null, avatar: null } });
function answers(friendsReads: Record<number, { error?: boolean; lifts?: ReturnType<typeof rec>[] }>) {
  control.answers = {
    [tonightSessionSpec.path]: { data: { isRestDay: false, session: { name: 'Legs', exercises: [{ exerciseName: 'Back Squat' }, { exerciseName: 'Bench Press' }] } } },
    '/api/personal-records': { data: { records: [rec(SQUAT, 142), rec(BENCH, 95)] } },
    '/api/exercise-library': { data: { exercises: library } },
  };
  for (const [n, read] of Object.entries(friendsReads)) {
    control.answers[friendLiftsSpec(UUID(Number(n))).path] = read.error ? { error: true } : { data: { lifts: read.lifts ?? [] } };
  }
}

beforeEach(() => {
  control.requested = [];
  control.refreshed = [];
  control.onRefresh = () => {};
  control.gate = 'on';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered: figures per exercise, each line one TalkBack label, a failed friend has its own Retry and the others stay shown', async () => {
  answers({ 1: { lifts: [rec(SQUAT, 160), rec(BENCH, 92)] }, 2: { error: true }, 3: { lifts: [rec(SQUAT, 105)] } });
  control.answers[friendsSpec.path] = { data: { friendships: [friendship(1, 'Sam Test'), friendship(2, 'Priya Test'), friendship(3, 'Jo Test')] } };
  await render();
  const labels = [...doc().querySelectorAll('[data-accessible]')].map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Back Squat: you 142 kg. Jo Test 105 kg, Sam Test 160 kg.', 'Bench Press: you 95 kg. Sam Test 92 kg.']);
  assert.match(text(), /Couldn’t load Priya Test’s lifts/);
  assert.doesNotMatch(text(), /Couldn’t load (Sam|Jo) Test/);
  control.onRefresh = (path) => {
    if (path === friendLiftsSpec(UUID(2)).path) control.answers[path] = { data: { lifts: [rec(BENCH, 99)] } };
  };
  await dom.click('Retry Priya Test');
  await settle();
  assert.doesNotMatch(text(), /Couldn’t load/);
  assert.match(text(), /Bench Press: you 95 kg\. Priya Test 99 kg, Sam Test 92 kg\./);
  assert.equal(control.requested.some((p) => p.includes('00000000-0000')) , true);
  assert.doesNotMatch(text(), /00000000-0000/, 'no account id is shown');
});

test('rendered: a friend list that is empty still shows your own figures and says there are no friends', async () => {
  answers({});
  control.answers[friendsSpec.path] = { data: { friendships: [] } };
  await render();
  assert.match(text(), /Back Squat: you 142 kg\./);
  assert.match(text(), /no accepted friends yet/);
});

test('rendered: off, nothing is read', async () => {
  control.gate = 'off';
  control.answers = {};
  await render();
  assert.match(text(), /off/);
  assert.deepEqual(control.requested, []);
});

// ── #4835: a planned exercise is matched by its own id from the program's exercise ids, names only as the fallback ──
const ids = (...entries: (string | null)[]) => ({ sessions: [{ position: 2, exercises: entries.map((exerciseId, position) => ({ position, exerciseId })) }] });
const night = (names: string[]) => ({ programId: 'prog-1', position: 2, exercises: names.map((exerciseName, position) => ({ exerciseName, position })) });

test('#4835: a planned exercise whose name matches a different library entry is matched by its real id', () => {
  // The library has a "Back Squat" (SQUAT), but the plan's "Back Squat" is the exercise OTHER_SQUAT.
  const planned = night(['Back Squat']);
  const resolved = plannedIdsFromRead(planned, ids(OTHER_SQUAT));
  assert.deepEqual(resolved, [OTHER_SQUAT]);
  const friends = [friend(1, 'Sam Test', [rec(OTHER_SQUAT, 200), rec(SQUAT, 160)])];
  const mine = [rec(SQUAT, 140), rec(OTHER_SQUAT, 120)];
  assert.deepEqual(tonightRows(['Back Squat'], library, mine, friends, resolved), [{ exercise: 'Back Squat', exerciseType: null, mineKg: 120, friends: [{ name: 'Sam Test', kg: 200 }] }]);
  // Without the ids the old name fallback resolves it to the library's Back Squat, the other exercise.
  assert.deepEqual(tonightRows(['Back Squat'], library, mine, friends), [{ exercise: 'Back Squat', exerciseType: null, mineKg: 140, friends: [{ name: 'Sam Test', kg: 160 }] }]);
});

test('#4835: an exercise the read gives no id (custom) is left out, never guessed from its name', () => {
  const resolved = plannedIdsFromRead(night(['Back Squat', 'Bench Press']), ids(null, BENCH));
  assert.deepEqual(resolved, [null, BENCH]);
  const rows = tonightRows(['Back Squat', 'Bench Press'], library, [rec(SQUAT, 140), rec(BENCH, 95)], [], resolved);
  assert.deepEqual(rows.map((row) => row.exercise), ['Bench Press']);
});

test('#4835: ids that cannot be trusted give no list, so the names are used', () => {
  const planned = night(['Back Squat', 'Bench Press']);
  assert.equal(plannedIdsFromRead(planned, null), null);
  assert.equal(plannedIdsFromRead(planned, ids(SQUAT)), null, 'a different number of exercises on the server');
  assert.equal(plannedIdsFromRead({ ...planned, position: 7 }, ids(SQUAT, BENCH)), null, 'no such session in the answer');
  assert.equal(plannedIdsFromRead({ programId: 'prog-1', exercises: planned.exercises }, ids(SQUAT, BENCH)), null, 'an older server sends no session position');
  assert.equal(plannedIdsFromRead({ ...planned, exercises: [{ exerciseName: 'Back Squat' }, { exerciseName: 'Bench Press' }] }, ids(SQUAT, BENCH)), null, 'no exercise positions');
});

// ── #4846: the next-session answer leaves out exercises the plan drops that cycle; the rest are matched by position ──
test('#4846: a session with one exercise dropped for the cycle still matches the rest by position', () => {
  const dropped = { programId: 'prog-1', position: 2, exercises: [{ exerciseName: 'Back Squat', position: 0 }, { exerciseName: 'Row', position: 2 }] };
  // The program read still lists the dropped exercise at position 1.
  assert.deepEqual(plannedIdsFromRead(dropped, ids(SQUAT, BENCH, UUID(904))), [SQUAT, UUID(904)]);
  // A planned position the read does not have still falls back to names.
  assert.equal(plannedIdsFromRead(dropped, ids(SQUAT, BENCH)), null);
});

test('#4874 rendered: the status label is the screen title', async () => {
  answers({ 1: { lifts: [rec(SQUAT, 160)] } });
  control.answers[friendsSpec.path] = { data: { friendships: [friendship(1, 'Sam Test')] } };
  await render();
  assert.equal(doc().querySelector('[data-status]')!.getAttribute('data-status'), doc().querySelector('main')!.getAttribute('data-title'));
});
