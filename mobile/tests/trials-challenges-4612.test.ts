import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';
import { control as shared } from './fixtures/trials-group-d-stubs.ts';
import type { ChallengeSummary } from '../src/features/trials/data/friend-challenges.ts';
import { resultText } from '../src/features/trials/data/team-week-lines.ts';
import { joinedScreen, trialById, TRIAL_JOINS } from '../src/features/trials/registry.ts';

// #4612 group 6: the five challenge Trials are one screen, Challenges.
const stubs = here('./trials-challenges-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../data/useTrialResource'];
const dom = await loadDom([
  {
    from: src('screens/ChallengesTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useFriendChallenges', '../components/TrialOff', '../components/TrialLinks', '../components/TargetFigures', '../components/CrewTotalsSection', '../components/NewChallenge'],
  },
  { from: src('components/ChallengeCards.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('components/ReadFailedCard.tsx'), to: stubs, specifiers: SHARED.slice(0, 2) },
]);
const { ChallengesTrialScreen } = await import('../src/features/trials/screens/ChallengesTrialScreen.tsx');
const { Share } = (await import('react-native')) as unknown as { Share: { share: (content: { message: string }) => Promise<unknown> } };
Share.share = async (content) => {
  control.shared.push(content.message);
  return {};
};
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(ChallengesTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};

const ID = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const summary = (n: number, over: Partial<ChallengeSummary> = {}): ChallengeSummary => ({
  id: ID(n),
  metric: 'sessions',
  mode: 'team',
  target: 10,
  startsOn: '2026-12-07',
  endsOn: '2026-12-13',
  myState: 'accepted',
  finished: false,
  creatorId: null,
  creatorName: 'Test creator',
  isCreator: false,
  memberCount: 4,
  ...over,
});
const board = (challenge: ChallengeSummary, over: Record<string, unknown> = {}) => ({
  data: { challenge, total: 7, target: challenge.target, reached: false, daysLeft: 4, memberCount: challenge.memberCount, asOf: '2026-12-10T00:00:00Z', ...over },
});
const list = (...challenges: unknown[]) => ({ data: { challenges, asOf: '2026-12-10T00:00:00Z' } });

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the five old Trials and their screens are now Challenges', () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'challenges')!;
  assert.deepEqual(join.from.map((old) => old.id), ['friends-challenges', 'challenge-sizer', 'team-week-catch-up', 'team-week-result', 'crew-totals']);
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-challenges');
  }
});

test('a running team week says what is left, and a finished one shares exactly the result text', async () => {
  const running = summary(1);
  const done = summary(2, { finished: true });
  control.reads['/api/friends/challenges'] = list(running, done);
  control.boards[running.id] = board(running);
  control.boards[done.id] = board(done, { total: 11, reached: true, daysLeft: 0 });
  await render();
  assert.match(text(), /7 of 10 sessions with 4 days left: 3 to go, under 1 a day\./);
  // Shown, not only shared, with how many were in it.
  assert.match(text(), /11 of 10 sessions, 4 people\. Reached\./);
  await dom.click('Share this result');
  assert.deepEqual(control.shared, [resultText(done, { total: 11, target: 10, reached: true, daysLeft: 0, memberCount: 4 })]);
});

test('an invite is answered on Friends: this screen only points there', async () => {
  control.reads['/api/friends/challenges'] = list(summary(1, { myState: 'invited' }));
  await render();
  assert.match(text(), /1 invite is waiting for you on Friends\./);
  assert.doesNotMatch(text(), /Accept|Decline/);
  await dom.click('Open Friends');
  assert.deepEqual(control.opened, ['friends']);
});

test('the figures, the friends list and the crew totals are not read until asked for', async () => {
  control.reads['/api/friends/challenges'] = list();
  await render();
  assert.deepEqual([...new Set(control.asked.map((read) => read.path))], ['/api/friends/challenges']);
  assert.doesNotMatch(text(), /figures-mounted|crew-mounted|new-mounted/);
  await dom.click('Figures for a target');
  assert.match(text(), /figures-mounted/);
  assert.doesNotMatch(text(), /crew-mounted/);
  await dom.click('New challenge');
  assert.match(text(), /new-mounted/);
});

test('a failed list read is never “no challenges”, and off reads nothing', async () => {
  control.reads['/api/friends/challenges'] = { data: null, error: 'down' };
  await render();
  assert.match(text(), /Couldn’t load your challenges/);
  assert.doesNotMatch(text(), /No challenges yet/);
  shared.gate = 'off';
  control.asked = [];
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((read) => read.gate !== 'on'));
});

test('switches that can’t be read show only the failed card, and its Retry asks for them again', async () => {
  control.reads['/api/friends/challenges'] = list(summary(1));
  shared.gate = 'failed';
  await render();
  assert.equal(text(), 'Couldn’t load your challengesCheck your connection and try again.Retry');
  await dom.click('Retry');
  assert.equal(shared.switchRetries, 1);
});

test('a team week down to two says each can work out the other’s total, and with three it does not', async () => {
  const running = summary(1, { memberCount: 2 });
  control.reads['/api/friends/challenges'] = list(running);
  control.boards[running.id] = board(running);
  await render();
  assert.match(text(), /With two of you, each can work out the other’s total\./);
  control.boards[running.id] = board(running, { memberCount: 3 });
  await render();
  assert.doesNotMatch(text(), /With two of you/);
});

test('a saved list draws the page while the switches are read, but Figures and Crew totals wait (#5083)', async () => {
  shared.gate = 'loading';
  control.reads['/api/friends/challenges'] = list();
  await render();
  assert.match(text(), /No challenges yet/);
  assert.doesNotMatch(text(), /Figures for a target|Crew totals/);
  shared.gate = 'on';
  await render();
  assert.match(text(), /Figures for a target/);
  assert.match(text(), /Crew totals/);
});
