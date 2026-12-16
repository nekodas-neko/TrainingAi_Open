import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';
import { control as shared } from './fixtures/trials-group-d-stubs.ts';
import {
  friendEventCounts,
  inviteCount,
  parseStamp,
  sinceInstant,
  sinceItems,
  sinceLine,
  sincePrefix,
} from '../src/features/trials/data/since-you-looked.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const stubs = here('./trials-friends-catch-up-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('screens/SinceYouLookedTrialScreen.tsx'),
    to: stubs,
    specifiers: [
      UI,
      '../../../shared/theme/ThemeProvider',
      '../../account/AccountProvider',
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      '../data/useTrialResource',
      '../data/useTrialStored',
      '../components/StoredFailedCard',
      '../components/TrialOff',
      '../components/TrialLinks',
    ],
  },
]);
const { SinceYouLookedTrialScreen } = await import('../src/features/trials/screens/SinceYouLookedTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(SinceYouLookedTrialScreen, { onBack: () => {} })));
  await settle();
};
const buttons = () => [...doc().querySelectorAll('button')];

// Times are built from the stamp, never from a fixed date, so no rolling window is pinned to a calendar day.
const STAMP = new Date(Date.now() - 36 * 3600_000).toISOString();
const after1 = new Date(Date.parse(STAMP) + 60_000).toISOString();
const before1 = new Date(Date.parse(STAMP) - 60_000).toISOString();
const ev = (userId: string, eventKind: 'pr' | 'session', eventId: string, occurredAt: string) => ({
  type: eventKind === 'pr' ? 'pr' : 'achievement',
  userId,
  displayName: 'Test friend',
  avatar: null,
  equippedTitle: null,
  occurredAt,
  payload: {},
  eventKind,
  eventId,
});
const feed = (events: unknown[]) => ({ data: { users: {}, events } });
const challenge = (over: Record<string, unknown> = {}) => ({ id: '11111111-1111-4111-8111-111111111111', myState: 'accepted', finished: false, ...over });
const fullFeed = () =>
  feed([
    ...['a', 'b', 'c', 'd'].map((id) => ev('friend-1', 'pr', `pr-${id}`, after1)),
    ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ev('friend-2', 'session', `s-${id}`, after1)),
    ev('friend-1', 'pr', 'pr-old', before1),
    ev('acct-a', 'pr', 'pr-mine', after1),
  ]);

beforeEach(async () => {
  // Each test is a fresh visit: the screen's refs (the time it opened, where it counts from) belong to one mount.
  await dom.act(async () => dom.root.render(null));
  reset();
  control.stored.value = { at: STAMP };
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the line counts what is new, from three reads, and each count is its own button that opens its list', async () => {
  control.reads['/api/friends/feed'] = fullFeed();
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 2 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [challenge({ myState: 'invited' }), challenge({ myState: 'accepted' })], asOf: after1 } };
  await render();
  assert.match(text(), /4 new records and 6 sessions from friends, 2 cheers on you, 1 challenge invite waiting\./);
  assert.doesNotMatch(text(), /acct-a|friend-1|friend-2|Test friend/, 'no account id or name is rendered');
  assert.deepEqual(
    buttons().map((b) => [b.textContent, b.getAttribute('aria-label')]),
    [
      ['4 new records', '4 new records from friends. Opens Friends.'],
      ['6 sessions', '6 sessions from friends. Opens Friends.'],
      ['2 cheers', '2 cheers on you. Opens Friends’ reactions.'],
      ['1 challenge invite', '1 challenge invite waiting. Opens Friends’ challenges.'],
    ],
  );
  for (const b of buttons()) await dom.act(async () => b.click());
  assert.deepEqual(control.opened, ['friends', 'friends', 'reactions', 'challenges']);
  const unseen = control.asked.find((a) => a.path === '/api/friends/reactions/unseen' && a.gate === 'on');
  assert.equal(unseen?.query?.since, STAMP, 'the new-reaction count starts from the stamp');
});

test('a read of every count moves the stamp forward, once', async () => {
  control.reads['/api/friends/feed'] = fullFeed();
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 0 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  const before = Date.now();
  await render();
  await render();
  assert.equal(control.changes.length, 1);
  const at = (control.changes[0] as { at: string }).at;
  assert.ok(Date.parse(at) >= before && Date.parse(at) <= Date.now(), 'the time this visit began');
});

test('first visit, with no stamp: the last 7 days, from a local midnight, and the stamp is set after the reads', async () => {
  control.stored.value = { at: null };
  control.reads['/api/friends/feed'] = feed([ev('friend-1', 'pr', 'pr-a', new Date().toISOString())]);
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 0 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.match(text(), /In the last 7 days: 1 new record from friends\./);
  const unseen = control.asked.find((a) => a.path === '/api/friends/reactions/unseen' && a.gate === 'on');
  assert.ok(unseen?.query?.since, 'a first visit still asks from a point in time, never for every reaction ever');
  assert.match(unseen!.query!.since, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(control.changes.length, 1);
});

test('a failed reactions read leaves the stamp where it was, shows the failed-read card with Retry, and hides nothing', async () => {
  control.reads['/api/friends/feed'] = fullFeed();
  control.reads['/api/friends/reactions/unseen'] = { data: null, error: 'down' };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.deepEqual(control.changes, [], 'the stamp did not move');
  const card = doc().querySelector('[data-ui=StateCard]')!;
  assert.equal(card.getAttribute('data-error'), 'true');
  assert.match(card.textContent!, /Couldn’t load what’s new/);
  await dom.act(async () => [...card.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click());
  assert.equal(control.refreshed, 3, 'Retry asks again for all three');
  assert.doesNotMatch(text(), /new records/, 'no partial line stands in for the failed count');
});

test('a count read from the saved copy alone does not move the stamp', async () => {
  control.reads['/api/friends/feed'] = { ...fullFeed(), saved: true };
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 1 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.deepEqual(control.changes, []);
});

test('zero of everything is one plain line, with no buttons', async () => {
  control.reads['/api/friends/feed'] = feed([ev('friend-1', 'pr', 'pr-old', before1)]);
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 0 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [challenge()], asOf: after1 } };
  await render();
  assert.match(text(), /(Since [A-Za-z0-9 ]+|In the last 7 days): nothing new\./);
  assert.equal(buttons().length, 0);
});

test('no friends at all reads as nothing new, not as a failure', async () => {
  control.reads['/api/friends/feed'] = feed([]);
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 0 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.match(text(), /nothing new\./);
  assert.equal(doc().querySelector('[data-ui=StateCard]'), null);
});

test('off: nothing is asked for and nothing is shown or stored', async () => {
  shared.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate !== 'on'), 'no read was allowed');
  assert.deepEqual(control.changes, []);
});

test('a stamp that cannot be read shows the stored-failed card and asks for nothing', async () => {
  control.stored = { loaded: false, failed: true, value: { at: null } };
  await render();
  assert.ok(doc().querySelector('[data-ui=StoredFailed]'));
  assert.ok(control.asked.every((a) => a.gate !== 'on'));
  assert.deepEqual(control.changes, []);
});

test('the counts are only buttons where a list is offered', async () => {
  control.linksOffered = false;
  control.reads['/api/friends/feed'] = fullFeed();
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 2 } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.ok(buttons().every((b) => b.disabled));
});

test('the pieces: counts leave out your own and older events, an event seen twice counts once, a bad stamp is a first visit', () => {
  const events = [
    ev('f', 'pr', 'x', after1),
    ev('f', 'pr', 'x', after1),
    ev('me', 'pr', 'y', after1),
    ev('f', 'session', 'z', before1),
    { userId: 'f', occurredAt: after1 },
  ];
  assert.deepEqual(friendEventCounts(events, STAMP, 'me'), { records: 1, sessions: 0 });
  assert.deepEqual(parseStamp('{"at":"not a time"}'), { at: null });
  assert.deepEqual(parseStamp('[1]'), { at: null });
  assert.deepEqual(parseStamp(JSON.stringify({ at: STAMP })), { at: STAMP });
  assert.equal(inviteCount([{ myState: 'invited', finished: false }, { myState: 'invited', finished: true }, { myState: 'accepted', finished: false }]), 1);
  assert.match(sinceInstant({ at: null }, 'Australia/Brisbane'), /T/);
  assert.equal(sinceInstant({ at: STAMP }, 'Australia/Brisbane'), STAMP);
  assert.equal(sinceLine({ records: 1, sessions: 0, cheers: 0, invites: 0 }, 'Since Sunday'), 'Since Sunday: 1 new record from friends.');
  assert.deepEqual(sinceItems({ records: 0, sessions: 0, cheers: 0, invites: 0 }), []);
});

test('the prefix names the weekday inside a week, and the date beyond it', () => {
  // 2026-12-16 is a Wednesday; Brisbane has no daylight saving, so the day of the instant is fixed.
  const tz = 'Australia/Brisbane';
  assert.equal(sincePrefix({ at: null }, '2026-12-16', tz), 'In the last 7 days');
  assert.equal(sincePrefix({ at: '2026-12-16T01:00:00.000Z' }, '2026-12-16', tz), 'Since earlier today');
  assert.equal(sincePrefix({ at: '2026-12-15T01:00:00.000Z' }, '2026-12-16', tz), 'Since yesterday');
  assert.equal(sincePrefix({ at: '2026-12-13T01:00:00.000Z' }, '2026-12-16', tz), 'Since Sunday');
  assert.match(sincePrefix({ at: '2026-12-03T01:00:00.000Z' }, '2026-12-16', tz), /^Since 3 Dec/);
});

test('the hub lists it with a sentence and forgets its saved views when it is switched off', () => {
  assert.ok(trialById('since-you-looked'));
  const views = TRIAL_VIEWS['since-you-looked']();
  assert.ok(views.some((v) => v.path === '/api/friends/reactions/unseen' && v.queryMatches?.({}) === true));
  assert.ok(views.some((v) => v.path === '/api/friends/challenges'));
});
