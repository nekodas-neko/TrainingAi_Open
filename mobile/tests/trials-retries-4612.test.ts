import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { gate, keyOf, reads, rereads } from './fixtures/trials-cards-stubs.ts';
import { stored } from './fixtures/trials-retries-stubs-4612.ts';
import { MILESTONES_SEEN_KEY } from '../src/features/trials/data/milestones.ts';
import { SINCE_KEY } from '../src/features/trials/data/since-you-looked.ts';
import { achievementsSpec } from '../src/features/rewards/data/models.ts';
import { trophyPinsSpec } from '../src/features/rewards/data/trophy.ts';
import { friendProfileSpec, friendsSpec, feedSpec, leaderboardSpec } from '../src/features/social/data/models.ts';
import { sizerWeekSpec, sizerWindows } from '../src/features/trials/data/challenge-sizer.ts';
import { friendLiftsSpec } from '../src/features/trials/data/friend-compare.ts';
import { challengesSpec, scoreboardSpec } from '../src/features/trials/data/friend-challenges.ts';
import { reactionsSpec, unseenSpec } from '../src/features/trials/data/friend-reactions.ts';
import { togetherFeedSpec } from '../src/features/trials/data/together-days.ts';
import { tonightSessionSpec } from '../src/features/trials/data/tonight-lifts.ts';
import { librarySpec, recordsSpec, streakDataSpec } from '../src/features/workouts/data/models.ts';

// #4612 / #4824: every Retry on the joined friends screens asks for the read that failed, not for nothing.
const stubs = here('./trials-retries-stubs-4612.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = [
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../workouts/WorkoutProvider',
  '../../workouts/logging/WorkoutJournalProvider',
  '../../workouts/data/WorkoutDataProvider',
  '../data/useTrialResource',
  '../data/useTrials',
  '../data/useTrialStored',
  '../components/TrialOff',
  '../components/TrialLinks',
  './TrialLinks',
  './SaveFailedNote',
  './StoredFailedCard',
  '../../account/AccountProvider',
];
const COMPONENTS = [
  'CompareLiftsTab', 'CompareAchievementsTab', 'FriendCompareSections', 'ChasingTrophySection', 'FriendPicker', 'CheerTab', 'RecordsTab', 'YourCheersTab',
  'SinceSection', 'MilestonesSection', 'ChallengeCards', 'CrewTotalsSection', 'TargetFigures', 'NewChallenge', 'StartChallengeSheet', 'InlineRetry', 'ReadFailedCard',
];
const dom = await loadDom([
  ...['CompareFriendTrialScreen', 'FriendsWeekTrialScreen', 'CheersTrialScreen', 'ChallengesTrialScreen'].map((name) => ({ from: src(`screens/${name}.tsx`), to: stubs, specifiers: SHARED })),
  ...COMPONENTS.map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: SHARED })),
  { from: src('data/useCheerQueue.ts'), to: stubs, specifiers: ['../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider'] },
  { from: src('data/useFriendChallenges.ts'), to: stubs, specifiers: ['../../workouts/data/WorkoutDataProvider'] },
  { from: src('data/useFriendReactions.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', './useTrialResource', './useTrials'] },
]);
const { CompareFriendTrialScreen } = await import('../src/features/trials/screens/CompareFriendTrialScreen.tsx');
const { FriendsWeekTrialScreen } = await import('../src/features/trials/screens/FriendsWeekTrialScreen.tsx');
const { CheersTrialScreen } = await import('../src/features/trials/screens/CheersTrialScreen.tsx');
const { ChallengesTrialScreen } = await import('../src/features/trials/screens/ChallengesTrialScreen.tsx');

type Spec = { path: string; query?: Record<string, unknown> };
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAM = U(2), SQUAT = U(901), PROG = U(555);
const today = todayInTz('UTC');
const at = `${today}T12:00:00.000Z`;
const put = (spec: Spec, data: unknown) => reads.set(keyOf(spec), { data });
const fail = (spec: Spec) => reads.set(keyOf(spec), { error: 'offline' });
/** A copy in hand whose update failed. */
const stale = (spec: Spec) => reads.set(keyOf(spec), { ...reads.get(keyOf(spec)), error: 'offline' });
const buttons = (label: string) => [...(globalThis as unknown as { document: Document }).document.querySelectorAll('button')].filter((button) => button.textContent === label);

const challenge = { id: U(700), metric: 'sessions', mode: 'team', target: 10, startsOn: today, endsOn: today, myState: 'accepted', finished: false, creatorId: null, creatorName: 'Test creator', isCreator: false, memberCount: 3 };
const lift = { exerciseId: SQUAT, exerciseName: 'Back Squat', estimated1rm: 100, achievedAt: at };
const weeks = sizerWindows(today).map(sizerWeekSpec);
const stampless = () => unseenSpec(null);

function everything() {
  reads.clear();
  put(friendsSpec, { friendships: [{ id: U(400), status: 'accepted', otherUser: { id: SAM, displayName: 'Sam Test', name: 'Sam Test', avatar: null } }] });
  put(togetherFeedSpec, { users: {}, events: [] });
  put(streakDataSpec, { trainedDays: {} });
  put(recordsSpec, { records: [lift] });
  put(friendLiftsSpec(SAM), { lifts: [lift] });
  put(tonightSessionSpec, { isRestDay: false, session: { name: 'Legs', programId: PROG, exercises: [{ exerciseName: 'Back Squat' }] } });
  put(librarySpec, { exercises: [{ id: SQUAT, name: 'Back Squat' }] });
  put(friendProfileSpec(SAM), { achievements: [], trophyCase: [] });
  put(achievementsSpec, { achievements: [] });
  put(trophyPinsSpec, { pins: [] });
  put(leaderboardSpec, { entries: [{ userId: 'me', displayName: 'Me', avatar: null, isSelf: true, weeklySessions: 1, weeklyStreak: 0, currentStreak: 1, allTimeStreak: 1, lastTrainedDate: today, allTimeSessions: 5, allTimeVolumeKg: 10 }, { userId: SAM, displayName: 'Sam Test', avatar: null, isSelf: false, weeklySessions: 1, weeklyStreak: 0, currentStreak: 1, allTimeStreak: 1, lastTrainedDate: today, allTimeSessions: 5, allTimeVolumeKg: 10 }] });
  put(feedSpec, { users: {}, events: [] });
  put(reactionsSpec, { reactions: [], asOf: at });
  put(challengesSpec, { challenges: [challenge], asOf: at });
  put(scoreboardSpec(challenge.id), { challenge, total: 1, target: 10, reached: false, daysLeft: 1, memberCount: 3, asOf: at });
}

const open = async (screen: unknown, props: Record<string, unknown> = {}) => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(screen, { onBack: () => {}, openProfile: () => {}, ...props })));
  await dom.act(async () => dom.wait(10));
};
/** Presses the one button of that name and returns the paths it asked for again. */
const press = async (label = 'Retry') => {
  const found = buttons(label);
  assert.equal(found.length, 1, `one “${label}” button, found ${found.length}`);
  rereads.paths = [];
  await dom.act(async () => found[0].click());
  return [...new Set(rereads.paths)].sort();
};
const paths = (...specs: Spec[]) => [...new Set(specs.map((spec) => spec.path))].sort();

beforeEach(() => {
  everything();
  gate.current = 'on';
  gate.retries = 0;
  stored.failed = null;
  stored.retried = [];
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('each screen’s Retry for unread Trial switches asks for the switches again', async () => {
  gate.current = 'failed';
  for (const screen of [CompareFriendTrialScreen, FriendsWeekTrialScreen, CheersTrialScreen, ChallengesTrialScreen]) {
    gate.retries = 0;
    await open(screen, { friendId: SAM });
    await press();
    assert.equal(gate.retries, 1);
  }
});

const compare = () => open(CompareFriendTrialScreen, { friendId: SAM });
const achievements = () => open(CompareFriendTrialScreen, { friendId: SAM, tab: 'achievements' });
const lifts = [recordsSpec, friendLiftsSpec(SAM), tonightSessionSpec, librarySpec];

test('Compare: the friends list, the days together and both tabs', async () => {
  fail(friendsSpec);
  await compare();
  assert.deepEqual(await press(), paths(friendsSpec));
  for (const [spec, mount, asked] of [
    [togetherFeedSpec, compare, [togetherFeedSpec, streakDataSpec]],
    [friendLiftsSpec(SAM), compare, lifts],
    [tonightSessionSpec, compare, lifts],
    [friendProfileSpec(SAM), achievements, [friendProfileSpec(SAM)]],
    [trophyPinsSpec, achievements, [achievementsSpec, trophyPinsSpec]],
  ] as const) {
    everything();
    fail(spec);
    await mount();
    assert.deepEqual(await press(), paths(...asked), spec.path);
  }
});

test('Compare: what neither of you has, unread and judged without a read', async () => {
  // Only the second part draws a Retry when your own achievements are what failed alongside the collection’s.
  put(friendProfileSpec(SAM), { achievements: [], trophyCase: [], degraded: ['trophies'] });
  await achievements();
  assert.deepEqual(await press(), paths(achievementsSpec, friendProfileSpec(SAM)));
  everything();
  fail(achievementsSpec);
  await achievements();
  const found = buttons('Retry');
  assert.equal(found.length, 2);
  rereads.paths = [];
  await dom.act(async () => found[1].click());
  assert.deepEqual(rereads.paths, [achievementsSpec.path]);
});

test('Friends’ week: the week, what is new, and the header', async () => {
  const week = () => open(FriendsWeekTrialScreen);
  fail(leaderboardSpec);
  await week();
  // The whole week is read again, what is new included.
  assert.deepEqual(await press(), paths(leaderboardSpec, feedSpec, stampless(), challengesSpec, reactionsSpec, friendsSpec));
  everything();
  fail(challengesSpec);
  await week();
  assert.deepEqual(await press(), paths(feedSpec, stampless(), challengesSpec, reactionsSpec));
  everything();
  stale(leaderboardSpec);
  await week();
  assert.deepEqual(await press('Header retry'), paths(leaderboardSpec, feedSpec, stampless(), challengesSpec, reactionsSpec, friendsSpec));
});

test('Friends’ week: what is kept on the phone and cannot be read is asked for again', async () => {
  for (const key of [SINCE_KEY, MILESTONES_SEEN_KEY]) {
    everything();
    stored.failed = key;
    stored.retried = [];
    await open(FriendsWeekTrialScreen);
    await press();
    assert.deepEqual(stored.retried, [key]);
  }
});

test('Cheers: each tab, with no copy and with a stale one', async () => {
  const cheerReads = [feedSpec, reactionsSpec, friendsSpec];
  for (const [tab, spec, asked] of [
    [null, feedSpec, cheerReads],
    ['records', feedSpec, [feedSpec]],
    ['yours', reactionsSpec, [reactionsSpec]],
  ] as const) {
    for (const break_ of [fail, stale]) {
      everything();
      break_(spec);
      await open(CheersTrialScreen, { tab });
      assert.deepEqual(await press(), paths(...asked), `${tab} ${break_.name}`);
    }
  }
});

test('Challenges: the list, a scoreboard and the header', async () => {
  const challenges = () => open(ChallengesTrialScreen);
  fail(challengesSpec);
  await challenges();
  assert.deepEqual(await press(), paths(challengesSpec));
  everything();
  fail(scoreboardSpec(challenge.id));
  await challenges();
  assert.deepEqual(await press(), paths(scoreboardSpec(challenge.id)));
  everything();
  stale(challengesSpec);
  await challenges();
  assert.deepEqual(await press('Header retry'), paths(challengesSpec));
});

test('Challenges: the sections that read when opened', async () => {
  const opened = async (button: string) => {
    await open(ChallengesTrialScreen);
    await dom.click(button);
    await dom.act(async () => dom.wait(10));
  };
  fail(friendsSpec);
  await opened('New challenge');
  assert.deepEqual(await press(), paths(friendsSpec));
  everything();
  fail(weeks[0]);
  await opened('Figures for a target');
  assert.deepEqual(await press(), paths(leaderboardSpec, ...weeks));
  const own = [recordsSpec, librarySpec, friendsSpec];
  everything();
  fail(librarySpec);
  await opened('Crew totals');
  assert.deepEqual(await press(), paths(...own));
  everything();
  stale(recordsSpec);
  await opened('Crew totals');
  // With the last copy shown, the friends already read are read again too.
  assert.deepEqual(await press(), paths(...own, friendLiftsSpec(SAM)));
  everything();
  fail(friendLiftsSpec(SAM));
  await opened('Crew totals');
  assert.deepEqual(await press(), paths(friendLiftsSpec(SAM)));
});
