import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';
import { control as shared } from './fixtures/trials-group-d-stubs.ts';
import type { ChallengeSummary } from '../src/features/trials/data/friend-challenges.ts';
import { finishedTeamWeeks, resultText } from '../src/features/trials/data/team-week-lines.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const stubs = here('./trials-friends-catch-up-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('screens/TeamWeekResultTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/InlineRetry', '../components/TrialOff'],
  },
]);
const { TeamWeekResultTrialScreen } = await import('../src/features/trials/screens/TeamWeekResultTrialScreen.tsx');
const { Share } = (await import('react-native')) as unknown as { Share: { share: (content: { message: string }) => Promise<unknown> } };
Share.share = async (content) => {
  control.shared.push(content.message);
  return {};
};
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(TeamWeekResultTrialScreen, { onBack: () => {} })));
  await settle();
};

const ID = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const summary = (n: number, over: Partial<ChallengeSummary> = {}): ChallengeSummary => ({
  id: ID(n),
  metric: 'sessions',
  mode: 'team',
  target: 10,
  startsOn: '2026-12-07',
  endsOn: '2026-12-13',
  myState: 'accepted',
  finished: true,
  creatorId: null,
  creatorName: 'Test creator',
  isCreator: false,
  memberCount: 4,
  ...over,
});
const board = (challenge: ChallengeSummary, over: Record<string, unknown> = {}) => ({
  data: { challenge, total: 11, target: challenge.target ?? 10, reached: true, daysLeft: 0, memberCount: challenge.memberCount, asOf: '2026-12-14T00:00:00Z', ...over },
});
const list = (...challenges: unknown[]) => ({ data: { challenges, asOf: '2026-12-14T00:00:00Z' } });
const shareButtons = () => [...doc().querySelectorAll('button')].filter((b) => b.textContent === 'Share this result');

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a reached sessions week: the text names the dates, the group total, the people and that it was reached, and Share sends exactly it', async () => {
  const c = summary(1);
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = board(c);
  await render();
  const expected = 'Team week, 7 to 13 Dec: 11 of 10 sessions, 4 people. Reached.';
  assert.match(text(), /Team week, 7 to 13 Dec: 11 of 10 sessions, 4 people\. Reached\./);
  assert.doesNotMatch(text(), /Test creator/, 'no person is named');
  assert.equal(doc().querySelector('section[aria-label]')!.getAttribute('aria-label'), expected);
  const [share] = shareButtons();
  assert.equal(share.getAttribute('aria-label'), 'Share the team week result for 7 to 13 Dec');
  await dom.act(async () => share.click());
  assert.deepEqual(control.shared, [expected]);
});

test('a week that fell short says so, and a volume week speaks in kilograms', async () => {
  const a = summary(1, { target: 10 });
  const b = summary(2, { metric: 'volume', target: 12000, startsOn: '2026-11-28', endsOn: '2026-12-04' });
  control.reads['/api/friends/challenges'] = list(a, b);
  control.boards[a.id] = board(a, { total: 6, reached: false });
  control.boards[b.id] = board(b, { total: 9400, reached: false, memberCount: 3 });
  await render();
  assert.match(text(), /Team week, 7 to 13 Dec: 6 of 10 sessions, 4 people\. Not reached\./);
  assert.match(text(), /Team week, 28 Nov to 4 Dec: 9,400 of 12,000 kg, 3 people\. Not reached\./);
  assert.equal(shareButtons().length, 2);
});

test('the newest finished week comes first', async () => {
  const older = summary(1, { startsOn: '2026-11-23', endsOn: '2026-11-29' });
  const newer = summary(2);
  control.reads['/api/friends/challenges'] = list(older, newer);
  control.boards[older.id] = board(older);
  control.boards[newer.id] = board(newer);
  await render();
  const cards = [...doc().querySelectorAll('section[aria-label]')];
  assert.match(cards[0].getAttribute('aria-label')!, /7 to 13 Dec/);
  assert.match(cards[1].getAttribute('aria-label')!, /23 to 29 Nov/);
});

test('a week of two carries the scoreboard’s note that each can work out the other’s total', async () => {
  const c = summary(1, { memberCount: 2 });
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = board(c);
  await render();
  assert.match(text(), /With two of you, each can work out the other’s total\./);
});

test('no friends, no team week, no finished one: the empty card, and a running week or a compete one is not offered', async () => {
  control.reads['/api/friends/challenges'] = list();
  await render();
  assert.match(text(), /No team week has ended/);
  await dom.act(async () => dom.root.render(null));
  control.reads['/api/friends/challenges'] = list(summary(1, { finished: false }), summary(2, { mode: 'compete', target: null }), summary(3, { myState: 'invited' }));
  await render();
  assert.match(text(), /No team week has ended/);
  assert.equal(shareButtons().length, 0);
});

test('a failed list read is the shared failed-read card with Retry; a failed scoreboard read is an inline Retry that names the week', async () => {
  control.reads['/api/friends/challenges'] = { data: null, error: 'down' };
  await render();
  assert.equal(doc().querySelector('[data-ui=StateCard]')!.getAttribute('data-error'), 'true');
  assert.doesNotMatch(text(), /No team week has ended/);
  await dom.act(async () => dom.root.render(null));
  const c = summary(1);
  control.reads['/api/friends/challenges'] = list(c);
  control.boards[c.id] = { data: null, error: 'down' };
  await render();
  const retry = [...doc().querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
  assert.equal(retry.getAttribute('aria-label'), 'Retry the 7 to 13 Dec result');
  assert.equal(shareButtons().length, 0, 'nothing to share until the total is read');
});

test('off: nothing is asked for and nothing is shown', async () => {
  shared.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate !== 'on'));
});

test('the text: reached or not, and a target met exactly', () => {
  const c = summary(1);
  const week = { total: 10, target: 10, daysLeft: 0, reached: true, memberCount: 1 };
  assert.equal(resultText(c, week), 'Team week, 7 to 13 Dec: 10 of 10 sessions, 1 person. Reached.');
  assert.equal(resultText(c, { ...week, total: 9, reached: false }), 'Team week, 7 to 13 Dec: 9 of 10 sessions, 1 person. Not reached.');
  assert.deepEqual(finishedTeamWeeks([summary(1), summary(2, { finished: false })]).map((w) => w.id), [ID(1)]);
});

test('the hub lists it, and switching it off forgets the saved challenge views unless another Trial still reads them', async () => {
  assert.ok(trialById('team-week-result'));
  assert.ok(TRIAL_VIEWS['team-week-result']().some((v) => v.path === '/api/friends/challenges' && v.queryMatches?.({}) === true));
  const forgotten: unknown[][] = [];
  const resources = { forgetViews: async (views: unknown[]) => void forgotten.push(views) };
  await forgetTrialViews(resources, 'team-week-result', ['team-week-catch-up']);
  assert.equal(forgotten.length, 0, 'the catch-up line still on reads the same views');
  await forgetTrialViews(resources, 'team-week-result', []);
  assert.equal(forgotten.length, 1);
});
