import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { leaderboardSpec, rankLabel, rankValue, type Metric } from '../src/features/social/data/models.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control } from './fixtures/friend-week-stubs-4996.ts';

// #4996 item 3: a friend's week on their profile, with the leaderboard's own figures. Made-up people.
const stubs = here('./friend-week-stubs-4996.ts');
const dom = await loadDom([
  { from: here('../../src/features/social/components/FriendWeekCard.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../workouts/data/WorkoutDataProvider'] },
]);
const { FriendWeekCard } = await import('../src/features/social/components/FriendWeekCard.tsx');
const row = (userId: string, isSelf: boolean, weeklySessions: number) => ({
  userId, displayName: 'Sam Test', avatar: null, equippedTitle: null, isSelf, weeklySessions, weeklyVolumeKg: 18200, weeklyStreak: 14, currentStreak: 6,
  allTimeSessions: 212, allTimeVolumeKg: 1400000, allTimeStreak: 19,
});
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent!;
const render = (userId: string) =>
  dom.act(async () => dom.root.render(dom.h(FriendWeekCard, { userId, children: dom.h('span', null, 'lifetime') })));

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  Object.assign(control, { entries: leaderboardSpec.schema.parse({ entries: [row('me', true, 1), row('sam', false, 4)] }).entries, error: null, readAt: Date.now() });
});
after(async () => dom.act(async () => dom.root.render(null)));

test('the three figures are the friend’s own leaderboard figures for this week, above All time', async () => {
  await render('sam');
  const entry = leaderboardSpec.schema.parse({ entries: [row('sam', false, 4)] }).entries[0];
  for (const [metric, label] of [['sessions', 'Sessions'], ['volume', 'Volume'], ['streak', 'Streak']] as [Metric, string][]) {
    const shown = rankLabel(rankValue(entry, 'weekly', metric), 'weekly', metric);
    const spoken = metric === 'streak' ? `Current streak: ${shown}` : `${label} this week: ${shown}`;
    assert.ok(doc().querySelector(`[aria-label="${spoken}"]`), `${label} reads ${shown}`);
  }
  assert.match(text(), /This week.*All time.*lifetime$/);
});

test('someone the leaderboard does not list has no card and no heading', async () => {
  await render('stranger');
  assert.equal(text(), 'lifetime');
  await render('me');
  assert.equal(text(), 'lifetime');
});

test('a leaderboard that could not be read shows no card', async () => {
  Object.assign(control, { entries: null, error: 'offline' });
  await render('sam');
  assert.equal(text(), 'lifetime');
});

test('an answer from before this week, or one whose re-read failed, is not shown as this week', async () => {
  Object.assign(control, { readAt: Date.now() - 8 * 86_400_000 });
  await render('sam');
  assert.ok(!doc().querySelector('[aria-label^="Sessions this week: 4"]'), 'last week’s figure is not shown');
  assert.doesNotMatch(text(), /18/);
  Object.assign(control, { readAt: Date.now(), error: 'Could not update this view. Showing saved data.' });
  await dom.act(async () => dom.root.render(null));
  await render('sam');
  assert.equal(text(), 'lifetime');
});
