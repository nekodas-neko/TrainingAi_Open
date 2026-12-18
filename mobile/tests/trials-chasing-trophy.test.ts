import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { CHASED_NONE, CHASED_NOTE, chasedCount, chasedTogether, progressText } from '../src/features/trials/data/chasing-trophy.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { gate } from './fixtures/trials-chasing-stubs.ts';
import { reads, refreshed } from './fixtures/trials-resource-stubs.ts';

// Chasing the same trophy. Made-up achievements; the clock is held at local midday of the fixture day before every test (#4855, #4901).
const row = (id: string, name: string, category: string, unlocked: boolean, current: number, goal: number) => ({
  id, name, description: '', icon: 'award', category, xpReward: 10, unlocked, progress: goal > 0 ? current / goal : 0, goal, current,
});
const MINE = [
  row('s30', 'Thirty days', 'Streaks', false, 12, 30),
  row('s60', 'Sixty days', 'Streaks', false, 12, 60),
  row('w10', 'Ten workouts', 'Workouts', false, 4, 10),
  row('w1', 'First workout', 'Workouts', true, 1, 1),
  row('v1', 'Big volume', 'Volume', false, 800, 1000),
  row('x1', 'Only you can see this', 'Workouts', false, 0, 5),
  row('u1', 'Unlisted category', 'Mystery', false, 0, 5),
];
const THEIRS = [
  row('s30', 'Thirty days', 'Streaks', false, 999, 30),
  row('s60', 'Sixty days', 'Streaks', true, 60, 60),
  row('w10', 'Ten workouts', 'Workouts', false, 888, 10),
  row('w1', 'First workout', 'Workouts', false, 0, 1),
  row('v1', 'Big volume', 'Volume', false, 777, 1000),
  row('u1', 'Unlisted category', 'Mystery', false, 0, 5),
];

test('a full history: the achievements both of you have not unlocked, per category in the app’s order, with your own progress', () => {
  const groups = chasedTogether(MINE, THEIRS);
  assert.deepEqual(groups.map((g) => g.category), ['Workouts', 'Volume', 'Streaks']);
  assert.equal(groups[0].text, 'Ten workouts (4 / 10)', 'First workout is unlocked by you, so it is left out');
  assert.equal(groups[2].text, 'Thirty days (12 / 30)', 'Sixty days is unlocked by your friend, so it is left out');
  assert.equal(chasedCount(groups), 3);
});

test('only an achievement in both lists counts, and a category the app does not list is not shown', () => {
  const ids = chasedTogether(MINE, THEIRS).flatMap((g) => g.items.map((i) => i.id));
  assert.ok(!ids.includes('x1'), 'one only you can see is not listed');
  assert.ok(!ids.includes('u1'), 'a category the app does not list is not shown');
});

test('a short and an empty history', () => {
  assert.deepEqual(chasedTogether(MINE, []), []);
  assert.deepEqual(chasedTogether([], THEIRS), []);
  assert.equal(chasedTogether([row('a', 'Alpha', 'Streaks', false, 0, 0)], [row('a', 'Alpha', 'Streaks', false, 0, 0)])[0].text, 'Alpha', 'no goal figure, no progress text');
  assert.equal(progressText(50, 30), '30 / 30', 'capped at the goal as the achievement’s own screen does');
  assert.equal(progressText(Number.NaN, 30), null);
});

test('nothing of the friend’s progress is read: the result is the same whatever their figures are', () => {
  const changed = THEIRS.map((r) => ({ ...r, current: r.current + 5, progress: 0.9 }));
  assert.deepEqual(chasedTogether(MINE, changed), chasedTogether(MINE, THEIRS));
  const source = readFileSync(new URL('../src/features/trials/data/chasing-trophy.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /other\.(current|progress|goal)|theirsById\.get\(.*\)\.(current|progress)/);
});

const stubs = here('./trials-chasing-stubs.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/trials/components/ChasingTrophySection.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', './InlineRetry', '../data/useTrials', '../data/useTrialResource'],
  },
]);
const { ChasingTrophySection } = await import('../src/features/trials/components/ChasingTrophySection.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
let profileReads = 0;
const mount = (over: Record<string, unknown> = {}) =>
  dom.act(async () =>
    dom.root.render(dom.h(ChasingTrophySection, { friendName: 'Sam Test', achievements: THEIRS, judgedWithoutRead: false, onRetry: () => void (profileReads += 1), ...over })),
  );

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12, 0, 0).getTime() });
  reads.clear();
  refreshed.length = 0;
  gate.current = 'on';
  profileReads = 0;
});
afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered: one TalkBack stop per category, your progress shown, and no figure of your friend’s', async () => {
  reads.set('/api/achievements', { data: { achievements: MINE } });
  await mount();
  assert.match(text(), /Chasing the same trophy/);
  assert.match(text(), /3 achievements neither of you has unlocked yet\./);
  assert.deepEqual(stops(), ['Workouts. Ten workouts (4 / 10).', 'Volume. Big volume (800 / 1,000).', 'Streaks. Thirty days (12 / 30).']);
  assert.ok(text().includes(CHASED_NOTE));
  for (const theirs of ['999', '888', '777', 'Sixty days']) assert.ok(!text().includes(theirs), `${theirs} is not shown`);
});

test('rendered: nothing in common says so; the Trial off draws nothing; a loading read shows a placeholder', async () => {
  reads.set('/api/achievements', { data: { achievements: MINE.map((r) => ({ ...r, unlocked: true })) } });
  await mount();
  assert.ok(text().includes(CHASED_NONE));
  gate.current = 'off';
  await mount();
  assert.equal(text(), '');
  gate.current = 'on';
  reads.clear();
  await mount();
  assert.ok(doc().querySelector('[data-ui="Skeleton"]'));
});

test('rendered: a friend with no achievements showing gets one plain line, not "nothing in common"', async () => {
  reads.set('/api/achievements', { data: { achievements: MINE } });
  await mount({ achievements: [] });
  assert.match(text(), /Sam Test has no achievements showing yet/);
  assert.ok(!text().includes(CHASED_NONE) && !text().includes(CHASED_NOTE));
  assert.deepEqual(stops(), []);
});

test('rendered: a failed read shows the shared Retry for it, named', async () => {
  reads.set('/api/achievements', { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load the comparison\./);
  await dom.act(async () => (doc().querySelector('button[aria-label="Retry the shared achievements"]') as HTMLButtonElement).click());
  assert.deepEqual(refreshed, ['/api/achievements']);
});

test('rendered: trophies judged without a read are not listed as locked; Retry reads both lists again', async () => {
  reads.set('/api/achievements', { data: { achievements: MINE } });
  await mount({ judgedWithoutRead: true });
  assert.match(text(), /could not all be judged just now/);
  assert.equal(stops().length, 0);
  await dom.act(async () => (doc().querySelector('button[aria-label="Retry the shared achievements"]') as HTMLButtonElement).click());
  assert.deepEqual(refreshed, ['/api/achievements']);
  assert.equal(profileReads, 1);
  reads.set('/api/achievements', { data: { achievements: MINE, degraded: ['sets'] } });
  await mount();
  assert.match(text(), /could not all be judged just now/, 'your own list marked the same way');
});

test('it is in the hub, on the friend profile, and reads nothing of the friend beyond the profile that screen drops on leaving', () => {
  const trial = trialById('chasing-trophy');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-chasing-trophy');
  assert.match(trial.sentence, /^On a friend’s profile: /);
  assert.deepEqual(TRIAL_VIEWS['chasing-trophy'](), []);
  const section = readFileSync(new URL('../src/features/trials/components/ChasingTrophySection.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(section, /friendProfileSpec|friendLiftsSpec|togetherFeedSpec/, 'it asks for no friend read of its own');
  const profile = readFileSync(new URL('../src/features/social/screens/FriendProfileScreen.tsx', import.meta.url), 'utf8');
  assert.match(profile, /useDropOnLeave\(profileSpec\)/, 'the profile’s figures are dropped on leaving (#4884)');
  assert.match(profile, /<ChasingTrophySection/);
});
