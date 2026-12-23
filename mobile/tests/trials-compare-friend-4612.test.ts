import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, panel, phone, reads, rereads, sync } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { achievementsSpec } from '../src/features/rewards/data/models.ts';
import { trophyPinsSpec } from '../src/features/rewards/data/trophy.ts';
import { carriedRecord } from '../src/features/trials/data/trial-state.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { friendProfileSpec, friendsSpec } from '../src/features/social/data/models.ts';
import { librarySpec, recordsSpec, streakDataSpec } from '../src/features/workouts/data/models.ts';
import { friendLiftsSpec } from '../src/features/trials/data/friend-compare.ts';
import { togetherFeedSpec } from '../src/features/trials/data/together-days.ts';
import { tonightSessionSpec } from '../src/features/trials/data/tonight-lifts.ts';
import { programExerciseIdsSpec } from '../src/features/trials/data/program-exercise-ids.ts';
import { joinedScreen, trialById, trialByScreen, TRIAL_JOINS, TRIALS } from '../src/features/trials/registry.ts';

// #4612 group 6: five friend Trials are one screen, Compare with a friend. It shows each old figure for one friend,
// and reads only what the open tab shows.
const join = TRIAL_JOINS.find((entry) => entry.into === 'compare-friend')!;
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../../workouts/data/WorkoutDataProvider', '../data/useTrialResource', '../data/useTrials'];
const dom = await loadDom(
  ['screens/CompareFriendTrialScreen', 'components/CompareLiftsTab', 'components/CompareAchievementsTab', 'components/FriendCompareSections', 'components/ChasingTrophySection', 'components/FriendPicker', 'components/InlineRetry', 'components/ReadFailedCard', 'components/TrialOff'].map((file) => ({ from: src(`${file}.tsx`), to: stubs, specifiers: [...SHARED, './InlineRetry', '../components/TrialOff'] })),
);
const { CompareFriendTrialScreen } = await import('../src/features/trials/screens/CompareFriendTrialScreen.tsx');

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAM = U(2), SQUAT = U(901), BENCH = U(902);
const today = todayInTz('UTC');
const day = (back: number) => shiftDateStr(today, -back);
const at = (back: number) => `${day(back)}T12:00:00.000Z`;
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fail = (spec: { path: string; query?: Record<string, unknown> }) => reads.set(keyOf(spec), { error: 'offline' });
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((node) => node.getAttribute('aria-label'));
const mount = async (friendId: string | null = SAM) => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(CompareFriendTrialScreen, { onBack: () => {}, friendId })));
  await dom.act(async () => dom.wait(10));
};

const friendship = { id: U(400), requesterId: U(1), addresseeId: SAM, status: 'accepted', createdAt: 'x', updatedAt: 'x', otherUser: { id: SAM, displayName: 'Sam Test', name: 'Sam Test', avatar: null, friendCode: null, equippedTitle: null } };
const lift = (exerciseId: string, exerciseName: string, estimated1rm: number) => ({ exerciseId, exerciseName, estimated1rm, achievedAt: at(3) });
const achievement = (id: string, name: string, unlocked: boolean) => ({ id, name, category: 'Workouts', unlocked, current: 4, goal: 10, progress: 0.4, xpReward: 1 });

function full() {
  put(friendsSpec, { friendships: [friendship] });
  put(togetherFeedSpec, { users: {}, events: [1, 2].map((back) => ({ type: 'achievement', eventKind: 'session', userId: SAM, occurredAt: at(back), payload: {} })) });
  put(streakDataSpec, { trainedDays: { [day(1)]: ['s'], [day(9)]: ['s'] } });
  put(recordsSpec, { records: [lift(SQUAT, 'Back Squat', 120), lift(BENCH, 'Bench Press', 92.5)] });
  put(friendLiftsSpec(SAM), { lifts: [lift(SQUAT, 'Back Squat', 112), lift(BENCH, 'Bench Press', 100)] });
  put(tonightSessionSpec, { isRestDay: false, session: { name: 'Push', exercises: [{ exerciseName: 'Bench Press' }] } });
  put(librarySpec, { exercises: [{ id: SQUAT, name: 'Back Squat' }, { id: BENCH, name: 'Bench Press' }] });
  put(friendProfileSpec(SAM), { achievements: [achievement('a', 'First ten', true), achievement('b', 'Hundred', false)], trophyCase: [] });
  put(achievementsSpec, { achievements: [achievement('a', 'First ten', false), achievement('b', 'Hundred', false)] });
  put(trophyPinsSpec, { pins: [] });
}

beforeEach(() => {
  reads.clear();
  asked.clear();
  phone.stored = null;
  rereads.paths = [];
  sync.localIds = {};
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the hub lists it once in place of the five, and each old screen name opens it', () => {
  assert.equal(join.from.length, 5);
  assert.equal(TRIALS.filter((trial) => trial.id === 'compare-friend').length, 1);
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-compare-friend', old.screen);
    assert.equal(trialByScreen(old.screen)?.id, 'compare-friend');
    assert.equal(push(initialNavigation, { screen: old.screen } as never).stack.at(-1)!.screen, 'more-trial-compare-friend');
  }
});

test('days together sit at the top, and the next session’s lift comes first and is marked', async () => {
  full();
  await mount();
  assert.match(text(), /You and Sam Test/);
  assert.match(text(), /Both trained on 1 of the last 56 days\./);
  const rows = stops().filter((label) => label?.includes('You:'));
  assert.equal(rows.length, 2);
  assert.match(rows[0]!, /^Bench Press\. On your next session\. You: 92\.5 kg · .+\. Sam Test: 100 kg · /);
  assert.match(rows[1]!, /^Back Squat\. You: 120 kg · .+\. Sam Test: 112 kg · /);
});

test('the Lifts tab reads no achievements, and the Achievements tab reads no lifts', async () => {
  full();
  await mount();
  const lifts = [friendsSpec, togetherFeedSpec, streakDataSpec, recordsSpec, friendLiftsSpec(SAM), tonightSessionSpec, librarySpec].map((spec) => spec.path);
  assert.deepEqual([...asked].sort(), lifts.sort());
  asked.clear();
  await dom.click('Achievements');
  assert.deepEqual([...asked].sort(), [friendsSpec, togetherFeedSpec, streakDataSpec, friendProfileSpec(SAM), achievementsSpec, trophyPinsSpec].map((spec) => spec.path).sort());
  assert.match(text(), /Only Sam Test: First ten/);
  assert.match(text(), /Neither of you has yet/);
  assert.match(text(), /Hundred \(4 \/ 10\)/);
});

test('switching tabs back and forth keeps one of each card and no sibling key is shared', async () => {
  full();
  const warnings: string[] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => void warnings.push(args.join(' '));
  try {
    await mount();
    const count = () => doc().querySelectorAll('[data-kind=card]').length;
    const first = count();
    for (let i = 0; i < 3; i++) {
      await dom.click('Achievements');
      await dom.click('Lifts');
    }
    assert.equal(count(), first);
  } finally {
    console.error = error;
  }
  assert.doesNotMatch(warnings.join('\n'), /same key/);
});

test('one failed read leaves the rest, and nothing reads as none while it loads or after it fails', async () => {
  full();
  fail(tonightSessionSpec);
  await mount();
  assert.match(text(), /Couldn’t load your next session/);
  assert.match(text(), /Back Squat/);
  full();
  fail(friendLiftsSpec(SAM));
  await mount();
  assert.match(text(), /Couldn’t load Sam Test’s lifts/);
  assert.match(text(), /Both trained on 1/);
  assert.doesNotMatch(text(), /do not log any of the same/);
  reads.clear();
  put(friendsSpec, { friendships: [friendship] });
  await mount();
  assert.doesNotMatch(text(), /do not log|no record|of the last 56 days/);
});

test('someone who is not an accepted friend shows nothing of theirs and reads nothing about them', async () => {
  full();
  put(friendsSpec, { friendships: [] });
  await mount();
  assert.match(text(), /No friends yet/);
  assert.deepEqual([...asked], [friendsSpec.path]);
});

test('from the hub it asks which friend first, reading only the friends list', async () => {
  full();
  await mount(null);
  assert.match(text(), /Pick a friend/);
  assert.deepEqual([...asked], [friendsSpec.path]);
});

// #4838: a bodyweight lift is a rep max, as it reads everywhere else, never kilograms.
test('a bodyweight lift on the next session reads as a rep max for both, and a lift you have not done says so', async () => {
  full();
  put(librarySpec, { exercises: [{ id: SQUAT, name: 'Back Squat' }, { id: BENCH, name: 'Pull-up', exerciseType: 'bodyweight' }] });
  put(tonightSessionSpec, { isRestDay: false, session: { name: 'Pull', exercises: [{ exerciseName: 'Pull-up' }] } });
  put(recordsSpec, { records: [] });
  put(friendLiftsSpec(SAM), { lifts: [lift(BENCH, 'Pull-up', 110)] });
  await mount();
  const row = stops().find((label) => label?.startsWith('Pull-up'))!;
  assert.match(row, /You: no record\. Sam Test: \d+ RM\.$/);
});

test('a lift the friend added themselves, with no library id, is read by its name and never as no record', async () => {
  full();
  put(friendLiftsSpec(SAM), { lifts: [{ ...lift(BENCH, 'Bench Press', 100), exerciseId: null }] });
  await mount();
  const row = stops().find((label) => label?.startsWith('Bench Press'))!;
  assert.match(row, /On your next session\. You: 92\.5 kg · .+\. Sam Test: 100 kg · /);
});

// The same name under another library id is another exercise, so its figure is not borrowed.
test('a friend’s record of another exercise with the same name is not read into the next session’s row', async () => {
  full();
  put(friendLiftsSpec(SAM), { lifts: [lift(U(999), 'Bench Press', 100)] });
  await mount();
  assert.match(stops().find((label) => label?.startsWith('Bench Press'))!, /Sam Test: no record/);
});

// #4835 / #4846: the next session’s exercises are matched by the program’s own ids, the names only as the fallback.
const PROG = U(555), PLANNED = U(950);
function planned(programId = PROG) {
  full();
  // The plan’s “Back Squat” is another exercise from the library’s “Back Squat”.
  put(tonightSessionSpec, { isRestDay: false, session: { name: 'Legs', programId, position: 0, exercises: [{ exerciseName: 'Back Squat', position: 0 }] } });
  put(recordsSpec, { records: [lift(SQUAT, 'Back Squat', 142), lift(PLANNED, 'Back Squat', 120)] });
}
const ids = () => put(programExerciseIdsSpec(PROG), { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: PLANNED }] }] });
const squat = () => stops().find((label) => label?.startsWith('Back Squat'))!;

test('a planned exercise is matched by the id the program read gives, not the library entry sharing its name', async () => {
  planned();
  ids();
  await mount();
  assert.match(squat(), /You: 120 kg/);
  assert.doesNotMatch(text(), /142/);
});

test('when the ids cannot be read the names are used, and pull to refresh reads the ids again', async () => {
  planned();
  fail(programExerciseIdsSpec(PROG));
  await mount();
  assert.match(squat(), /You: 142 kg/);
  await dom.act(async () => panel.onRefresh!());
  assert.ok(rereads.paths.includes(programExerciseIdsSpec(PROG).path), rereads.paths.join(' '));
});

test('a program made on the phone is asked about by its server id', async () => {
  planned('local-program-1');
  sync.localIds = { 'local-program-1': PROG };
  ids();
  await mount();
  assert.match(squat(), /You: 120 kg/);
});

test('one pull to refresh reads again once, not on every tab switched to afterwards', async () => {
  full();
  await mount();
  await dom.act(async () => panel.onRefresh!());
  assert.ok(rereads.paths.includes(friendLiftsSpec(SAM).path));
  rereads.paths = [];
  await dom.click('Achievements');
  await dom.click('Lifts');
  assert.deepEqual(rereads.paths, []);
});

test('a bodyweight lift reads the same when it is not on the next session', async () => {
  full();
  put(librarySpec, { exercises: [{ id: SQUAT, name: 'Back Squat' }, { id: BENCH, name: 'Pull-up', exerciseType: 'bodyweight' }] });
  put(recordsSpec, { records: [lift(BENCH, 'Pull-up', 105)] });
  put(friendLiftsSpec(SAM), { lifts: [lift(BENCH, 'Pull-up', 110)] });
  await mount();
  assert.match(stops().find((label) => label?.startsWith('Pull-up'))!, /You: \d+ RM · .+\. Sam Test: \d+ RM · /);
});

// The profile row stands where four sections stood, so it does not appear for someone who had none of them on.
test('a friend’s profile offers Compare only if one of its old sections was on, until the screen is opened', () => {
  const on = { on: true, lastOpened: null, verdict: null, note: '' };
  assert.equal(carriedRecord({ 'friends-tonight-lifts': on }, join)?.surfacesOff, true);
  for (const section of ['lift-compare', 'collection-compare', 'together-days', 'chasing-trophy'])
    assert.equal(carriedRecord({ [section]: on }, join)?.surfacesOff, undefined, section);
  const profile = readFileSync(new URL('../src/features/social/screens/FriendProfileScreen.tsx', import.meta.url), 'utf8');
  assert.match(profile, /useTrialSurfaceGate\('compare-friend'\)/);
});

// The togetherness feed is under a key of its own and saved nowhere; the friend's lifts and profile likewise.
test('nothing of the friend is saved on the phone', () => {
  assert.equal(togetherFeedSpec.cache(), false);
  assert.equal(friendLiftsSpec(SAM).cache(), false);
  assert.equal(friendProfileSpec(SAM).cache(), false);
  assert.deepEqual(TRIAL_VIEWS['compare-friend'](), []);
});
