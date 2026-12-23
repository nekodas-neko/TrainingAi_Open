import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, phone, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { feedSpec, leaderboardSpec } from '../src/features/social/data/models.ts';
import { weekRows } from '../src/features/trials/data/friends-progress.ts';
import { joinedScreen, trialById, TRIAL_JOINS, TRIALS } from '../src/features/trials/registry.ts';

// #4612 group 6: four friend Trials are one screen, Friends’ week.
const join = TRIAL_JOINS.find((entry) => entry.into === 'friends-weekly')!;
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrialResource', '../data/useTrials', '../data/useTrialStored'];
const dom = await loadDom([
  { from: src('screens/FriendsWeekTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../components/SinceSection', '../components/TrialOff', '../components/TrialLinks'] },
  ...['MilestonesSection', 'ReadFailedCard'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: [...SHARED, './SaveFailedNote', './StoredFailedCard'] })),
]);
const { FriendsWeekTrialScreen } = await import('../src/features/trials/screens/FriendsWeekTrialScreen.tsx');

const today = todayInTz('UTC');
const day = (back: number) => shiftDateStr(today, -back);
const entry = (userId: string, displayName: string, weeklySessions: number, streak: number, trained: number, isSelf = false) => ({
  userId, displayName, avatar: null, isSelf, weeklySessions, weeklyStreak: 0, currentStreak: streak, allTimeStreak: streak,
  lastTrainedDate: day(trained), allTimeSessions: 197, allTimeVolumeKg: 1000,
});
const entries = [entry('me', 'Me', 3, 9, 1, true), entry('a', 'Ari', 1, 0, 4), entry('s', 'Sam', 4, 12, 0)];
const events = [{ type: 'pr', userId: 's', occurredAt: `${today}T12:00:00.000Z`, payload: { exerciseName: 'Squat' } }];
const put = (spec: { path: string }, data: unknown) => reads.set(keyOf(spec), { data });
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
const opened: string[] = [];
const mount = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(FriendsWeekTrialScreen, { onBack: () => {}, openProfile: (id: string) => void opened.push(id) })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  reads.clear();
  asked.clear();
  opened.length = 0;
  phone.stored = null;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the hub lists it once in place of the four, and each old screen name opens it', () => {
  assert.equal(join.from.length, 4);
  assert.equal(TRIALS.filter((trial) => trial.id === 'friends-weekly').length, 1);
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-friends-week');
    assert.equal(push(initialNavigation, { screen: old.screen } as never).stack.at(-1)!.screen, 'more-trial-friends-week');
  }
});

test('one list by sessions this week: streak, last trained and records, you included', () => {
  const rows = weekRows(entries, events, today, 'UTC');
  assert.deepEqual(rows.map((row) => [row.place, row.name, row.sessions, row.currentDays, row.daysAgo, row.records]), [
    [1, 'Sam', 4, 12, 0, events.length],
    [2, 'You', 3, 9, 1, 0],
    [3, 'Ari', 1, 0, 4, 0],
  ]);
});

test('each friend is one stop that opens their profile, and the round numbers follow', async () => {
  put(leaderboardSpec, { entries });
  put(feedSpec, { users: {}, events });
  await mount();
  const sam = [...doc().querySelectorAll('button')].find((button) => button.getAttribute('aria-label')?.startsWith('1, Sam'))!;
  assert.match(sam.getAttribute('aria-label')!, /4 sessions this week\. Current streak 12 days\. Trained today\. 1 record in the recent feed\./);
  await dom.act(async () => sam.click());
  assert.deepEqual(opened, ['s']);
  assert.match(text(), /3 workouts to 200|3 workouts to 250|workouts to/);
  assert.match(text(), /You: 3 sessions, 2nd of 3 this week/);
  assert.deepEqual([...asked].sort(), [leaderboardSpec.path, feedSpec.path].sort());
});

test('a failed feed read keeps the round numbers and claims no last-trained day', async () => {
  put(leaderboardSpec, { entries });
  reads.set(keyOf(feedSpec), { error: 'offline' });
  await mount();
  assert.match(text(), /Couldn’t load your friends’ week/);
  assert.match(text(), /Close to a round number/);
  assert.doesNotMatch(text(), /No session in the recent feed|has trained yet/);
});

test('while the leaderboard loads, nothing says there are no friends', async () => {
  await mount();
  assert.doesNotMatch(text(), /No friends yet|trained yet|Close to a round number/);
});

test('with the last friend gone, their stored totals are dropped, yours are kept and no rows are drawn', async () => {
  phone.changes = [];
  phone.stored = { totals: { me: { sessions: 190, kg: 900 }, gone: { sessions: 50, kg: 500 } }, passed: [], day: day(1) };
  put(leaderboardSpec, { entries: entries.filter((row) => row.isSelf) });
  put(feedSpec, { users: {}, events: [] });
  await mount();
  assert.match(text(), /No friends yet/);
  assert.doesNotMatch(text(), /Close to a round number/);
  assert.deepEqual(Object.keys((phone.changes.at(-1) as { totals: object }).totals), ['me']);
});
