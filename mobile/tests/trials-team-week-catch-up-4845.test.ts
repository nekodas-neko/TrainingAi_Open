import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';
import { control as shared } from './fixtures/trials-group-d-stubs.ts';
import type { ChallengeSummary } from '../src/features/trials/data/friend-challenges.ts';
import { catchUpLine, catchUpSpoken, ofText, runningTeamWeeks, weekDates } from '../src/features/trials/data/team-week-lines.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const stubs = here('./trials-friends-catch-up-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('screens/TeamWeekCatchUpTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/InlineRetry', '../components/TrialOff'],
  },
]);
const { TeamWeekCatchUpTrialScreen } = await import('../src/features/trials/screens/TeamWeekCatchUpTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(TeamWeekCatchUpTrialScreen, { onBack: () => {} })));
  await settle();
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

test('a running week: what is left and about how much a day, from the group total alone', async () => {
  const c = summary(1);
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = board(c);
  await render();
  assert.match(text(), /Team week, 7 to 13 Dec/);
  assert.match(text(), /7 of 10 sessions with 4 days left: 3 to go, under 1 a day\./);
  const card = doc().querySelector('section[aria-label]')!;
  assert.equal(card.getAttribute('aria-label'), 'Team week, 4 people. 7 of 10 sessions with 4 days left: 3 to go, under 1 a day.');
  assert.doesNotMatch(text(), /Test creator/, 'no person is named');
  assert.doesNotMatch(text(), /With two of you/, 'with four people there is no two-person note');
});

test('a week of two says each can work out the other’s total, as the scoreboard does', async () => {
  const c = summary(1, { memberCount: 2 });
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = board(c);
  await render();
  assert.match(text(), /With two of you, each can work out the other’s total\./);
  assert.match(doc().querySelector('section[aria-label]')!.getAttribute('aria-label')!, /With two of you/);
});

test('the last day, a target reached, and a target already passed', async () => {
  const a = summary(1);
  const b = summary(2);
  const d = summary(3);
  control.reads['/api/friends/challenges'] = list(a, b, d);
  control.boards[a.id] = board(a, { daysLeft: 1 });
  control.boards[b.id] = board(b, { total: 10, reached: true, daysLeft: 3 });
  control.boards[d.id] = board(d, { total: 11, reached: true, daysLeft: 2 });
  await render();
  assert.match(text(), /7 of 10 sessions on the last day: 3 sessions to go today\./);
  assert.match(text(), /10 of 10 sessions: target reached\./);
  assert.match(text(), /11 of 10 sessions: target reached, 1 session over\./);
});

test('a volume week speaks in kilograms and rounds the daily share to a whole kilogram', async () => {
  const c = summary(1, { metric: 'volume', target: 12000 });
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = board(c, { total: 9400, daysLeft: 3 });
  await render();
  assert.match(text(), /9,400 of 12,000 kg with 3 days left: 2,600 kg to go, about 867 kg a day\./);
});

test('no friends, or no team week: the empty card says where one starts, and a finished or compete week is not listed', async () => {
  control.reads['/api/friends/challenges'] = list();
  await render();
  assert.match(text(), /No team week running/);
  await dom.act(async () => dom.root.render(null));
  const done = summary(1, { finished: true });
  const compete = summary(2, { mode: 'compete', target: null });
  control.reads['/api/friends/challenges'] = list(done, compete, summary(3, { myState: 'invited' }));
  await render();
  assert.match(text(), /No team week running/);
  assert.equal(doc().querySelectorAll('section[aria-label]').length, 0);
});

test('a failed list read is the shared failed-read card with Retry, never an empty list', async () => {
  control.reads['/api/friends/challenges'] = { data: null, error: 'down' };
  await render();
  const card = doc().querySelector('[data-ui=StateCard]')!;
  assert.equal(card.getAttribute('data-error'), 'true');
  assert.doesNotMatch(text(), /No team week running/);
  await dom.act(async () => [...card.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click());
  assert.equal(control.refreshed, 1);
});

test('a failed scoreboard read names what it retries, and the other week still shows', async () => {
  const a = summary(1);
  const b = summary(2);
  control.reads['/api/friends/challenges'] = list(a, b);
  control.boards[a.id] = { data: null, error: 'down' };
  control.boards[b.id] = board(b);
  await render();
  const retry = [...doc().querySelectorAll('button')].find((x) => x.textContent === 'Retry')!;
  assert.equal(retry.getAttribute('aria-label'), 'Retry the team week');
  assert.match(text(), /7 of 10 sessions with 4 days left/);
});

test('off: nothing is asked for', async () => {
  shared.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((x) => x.gate !== 'on'));
});

test('the arithmetic: whole shares are exact, others are “under” the next whole number, and no person enters it', () => {
  const week = { total: 4, target: 10, daysLeft: 3, reached: false, memberCount: 3 };
  assert.equal(catchUpLine('sessions', week), '4 of 10 sessions with 3 days left: 6 to go, 2 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 3 }), '3 of 10 sessions with 3 days left: 7 to go, under 3 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 9, daysLeft: 2 }), '9 of 10 sessions with 2 days left: 1 to go, under 1 a day.');
  assert.equal(catchUpLine('sessions', { ...week, total: 0, daysLeft: 1 }), '0 of 10 sessions on the last day: 10 sessions to go today.');
  assert.equal(catchUpLine('sessions', { ...week, total: 10 }), '10 of 10 sessions: target reached.');
  assert.equal(ofText('sessions', 1, 1), '1 of 1 session');
  assert.equal(catchUpSpoken('sessions', { ...week, memberCount: 1 }), 'Team week, 1 person. 4 of 10 sessions with 3 days left: 6 to go, 2 a day.');
  assert.equal(weekDates('2026-11-28', '2026-12-04'), '28 Nov to 4 Dec');
  assert.equal(runningTeamWeeks([summary(1), summary(2, { finished: true }), summary(3, { mode: 'compete' }), summary(4, { myState: 'invited' })]).length, 1);
});

test('the hub lists it, and switching it off forgets the saved challenge views', () => {
  assert.ok(trialById('team-week-catch-up'));
  assert.ok(TRIAL_VIEWS['team-week-catch-up']().some((v) => v.path === '/api/friends/challenges' && v.queryMatches?.({}) === true));
});
