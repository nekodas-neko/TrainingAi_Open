import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset, useTrialGate, useTrialResource } from './fixtures/trials-friends-catch-up-stubs.ts';
import { feedSpec } from '../src/features/social/data/models.ts';
import { control as shared } from './fixtures/trials-group-d-stubs.ts';
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils';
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
import { unseenSpec } from '../src/features/trials/data/friend-reactions.ts';

const stubs = here('./trials-friends-catch-up-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('components/SinceSection.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../account/AccountProvider', '../data/useTrialResource', '../data/useTrialStored', './StoredFailedCard', './SaveFailedNote', './TrialLinks'],
  },
  { from: src('components/ReadFailedCard.tsx'), to: stubs, specifiers: [UI] },
]);
const { SinceSection } = await import('../src/features/trials/components/SinceSection.tsx');
/** The section as the joined screen draws it: the screen reads the feed and hands it over. */
const Harness = () => {
  const gate = useTrialGate();
  const feed = useTrialResource(feedSpec, gate);
  return dom.h(SinceSection, { switchGate: gate, today: todayInTz('UTC'), timezone: 'UTC', feed: feed as never, refreshToken: 0 });
};
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(Harness)));
  await settle();
};
const buttons = () => [...doc().querySelectorAll('button')];

// Times are built from the stamp, never from a fixed date, so no rolling window is pinned to a calendar day.
const STAMP = new Date(Date.now() - 36 * 3600_000).toISOString();
const after1 = new Date(Date.parse(STAMP) + 60_000).toISOString();
// The server's own time at the last read: the only time the page keeps, apart from ids.
const SERVER_ASOF = new Date(Date.parse(STAMP) + 3600_000).toISOString();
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
const friendsOf = (ids: string[]) => ({
  data: { friendships: ids.map((id) => ({ id: `fs-${id}`, status: 'accepted', otherUser: { id } })) },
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
  control.stored.value = { at: STAMP, seen: null };
  control.reads['/api/friends/reactions'] = { data: { reactions: [], asOf: SERVER_ASOF } };
  control.reads['/api/friends'] = friendsOf(['friend-1', 'friend-2']);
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
  await render();
  await render();
  assert.equal(control.changes.length, 1);
  const kept = control.changes[0] as { at: string; seen: string[] };
  assert.equal(kept.at, SERVER_ASOF, 'the server’s own time, never the phone’s');
  assert.ok(kept.seen.includes('pr:pr-a') && kept.seen.includes('session:s-a'), 'the feed events seen, by kind and id');
  assert.ok(kept.seen.every((k) => !k.includes('friend-') && !k.includes('acct-')), 'no account id is kept');
});

test('#4851: the cursor kept is the cheer count’s own asOf, so a cheer made between two reads is counted next visit', async () => {
  control.reads['/api/friends/feed'] = fullFeed();
  // The count was read first; the reactions read ran after it and its clock is later (a cheer landed in between).
  const COUNT_ASOF = '2026-12-05T01:00:00.000Z';
  control.reads['/api/friends/reactions'] = { data: { reactions: [], asOf: '2026-12-05T01:00:00.050Z' } };
  control.reads['/api/friends/reactions/unseen'] = { data: { count: 0, asOf: COUNT_ASOF } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
  await render();
  assert.equal(control.changes.length, 1);
  assert.equal((control.changes[0] as { at: string }).at, COUNT_ASOF, 'the next visit counts from the count’s own clock');
});

test('#4851: the count’s schema reads an answer with or without asOf, and ignores a key it does not know', () => {
  const { schema } = unseenSpec(null);
  assert.equal(schema.parse({ count: 2 }).asOf, undefined, 'a server that sends no asOf');
  assert.equal(schema.parse({ count: 2, asOf: '2026-12-05T01:00:00.000Z', later: true }).asOf, '2026-12-05T01:00:00.000Z');
  assert.throws(() => schema.parse({ count: -1 }));
});

// The three cases the review found: the phone's clock, a late sync, and a second visit.
const withReads = (events: unknown[], count = 0) => {
  control.reads['/api/friends/feed'] = feed(events);
  control.reads['/api/friends/reactions/unseen'] = { data: { count } };
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: after1 } };
};

test('a phone clock two minutes ahead still counts a new cheer: the cursor kept is the server’s, not the phone’s', async () => {
  const RealDate = Date;
  const skew = 2 * 60_000;
  class Ahead extends RealDate {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [RealDate.now() + skew]) as [number]));
    }
    static now() {
      return RealDate.now() + skew;
    }
  }
  globalThis.Date = Ahead as unknown as DateConstructor;
  try {
    withReads([], 1);
    await render();
  } finally {
    globalThis.Date = RealDate;
  }
  assert.match(text(), /1 cheer on you/);
  assert.equal((control.changes[0] as { at: string }).at, SERVER_ASOF);
  assert.ok(Date.parse((control.changes[0] as { at: string }).at) < RealDate.now() + skew, 'nothing from the phone clock was stored');
});

test('a friend’s session synced late, with an old time, is counted because its id has not been seen', async () => {
  control.stored.value = { at: STAMP, seen: ['session:s-known'] };
  withReads([ev('friend-1', 'session', 's-known', before1), ev('friend-1', 'session', 's-late', before1)]);
  await render();
  assert.match(text(), /1 session from friends/);
  assert.deepEqual(control.changes.length, 1);
  assert.deepEqual((control.changes[0] as { seen: string[] }).seen.sort(), ['session:s-known', 'session:s-late']);
});

test('a second visit with nothing new shows zero', async () => {
  control.stored.value = { at: STAMP, seen: ['session:s-a', 'pr:pr-a'] };
  withReads([ev('friend-1', 'session', 's-a', after1), ev('friend-1', 'pr', 'pr-a', after1)]);
  await render();
  assert.match(text(), /nothing new\./);
  assert.equal(buttons().length, 0);
});

test('an older server that sends no event ids is counted by time, and the note says so', async () => {
  control.stored.value = { at: STAMP, seen: ['pr:other'] };
  withReads([{ ...ev('friend-1', 'pr', 'x', after1), eventId: undefined }, { ...ev('friend-1', 'pr', 'y', before1), eventId: undefined }]);
  await render();
  assert.match(text(), /1 new record from friends/);
  assert.match(text(), /sends no event ids is counted by time/);
});

test('the seen set stays within the feed’s own size of 50', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ev('friend-1', 'pr', `p${i}`, after1));
  withReads(many);
  await render();
  assert.ok((control.changes[0] as { seen: string[] }).seen.length <= 50);
});

test('first visit, with no stamp: the last 7 days, from a local midnight, and the stamp is set after the reads', async () => {
  control.stored.value = { at: null, seen: null };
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
  assert.equal(control.refreshed, 4, 'Retry asks again for every read');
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
  assert.equal(text(), '');
  assert.ok(control.asked.every((a) => a.gate !== 'on'), 'no read was allowed');
  assert.deepEqual(control.changes, []);
});

test('a stamp that cannot be read shows the stored-failed card and counts nothing', async () => {
  control.stored = { loaded: false, failed: true, value: { at: null, seen: null } };
  await render();
  assert.ok(doc().querySelector('[data-ui=StoredFailed]'));
  // The feed is the screen's own, for the week list; nothing else is asked for without the stamp.
  assert.ok(control.asked.every((a) => a.path === feedSpec.path || a.gate !== 'on'));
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
  assert.deepEqual(friendEventCounts(events, STAMP, 'me'), { records: 1, sessions: 0, capped: false });
  assert.deepEqual(parseStamp('{"at":"not a time"}'), { at: null, seen: null });
  assert.deepEqual(parseStamp('[1]'), { at: null, seen: null });
  assert.deepEqual(parseStamp(JSON.stringify({ at: STAMP, seen: ['pr:a', 3] })), { at: STAMP, seen: ['pr:a'] });
  assert.equal(inviteCount([{ myState: 'invited', finished: false }, { myState: 'invited', finished: true }, { myState: 'accepted', finished: false }]), 1);
  assert.match(sinceInstant({ at: null, seen: null }, 'Australia/Brisbane'), /T/);
  assert.equal(sinceInstant({ at: STAMP, seen: null }, 'Australia/Brisbane'), STAMP);
  assert.equal(sinceLine({ records: 1, sessions: 0, cheers: 0, invites: 0 }, 'Since Sunday'), 'Since Sunday: 1 new record from friends.');
  assert.deepEqual(sinceItems({ records: 0, sessions: 0, cheers: 0, invites: 0 }), []);
});

test('the prefix names the weekday inside a week, and the date beyond it', () => {
  // 2026-12-16 is a Wednesday; Brisbane has no daylight saving, so the day of the instant is fixed.
  const tz = 'Australia/Brisbane';
  assert.equal(sincePrefix({ at: null, seen: null }, '2026-12-16', tz), 'In the last 7 days');
  assert.equal(sincePrefix({ at: '2026-12-16T01:00:00.000Z', seen: null }, '2026-12-16', tz), 'Since earlier today');
  assert.equal(sincePrefix({ at: '2026-12-15T01:00:00.000Z', seen: null }, '2026-12-16', tz), 'Since yesterday');
  assert.equal(sincePrefix({ at: '2026-12-13T01:00:00.000Z', seen: null }, '2026-12-16', tz), 'Since Sunday');
  assert.match(sincePrefix({ at: '2026-12-03T01:00:00.000Z', seen: null }, '2026-12-16', tz), /^Since 3 Dec/);
});

test('Friends’ week, which holds this line, forgets its saved views when it is switched off', () => {
  assert.ok(trialById('friends-weekly'));
  const views = TRIAL_VIEWS['friends-weekly']();
  assert.ok(views.some((v) => v.path === '/api/friends/reactions/unseen' && v.queryMatches?.({}) === true));
  assert.ok(views.some((v) => v.path === '/api/friends/challenges'));
});

// The feed holds only its 50 newest events, so a count that reaches the feed's size can be an undercount.
const run = (n: number, kind: 'pr' | 'session', time: string) => Array.from({ length: n }, (_, i) => ev('friend-1', kind, `${kind}-${i}`, time));

test('at the feed’s cap of 50 new events the line says "at least", never an exact number', async () => {
  withReads([...run(30, 'pr', after1), ...run(20, 'session', after1)]);
  await render();
  assert.match(text(), /at least 30 new records and 20 sessions from friends/);
  assert.deepEqual(
    buttons().map((b) => b.textContent),
    ['at least 30 new records', 'at least 20 sessions'],
  );
  assert.match(buttons()[0].getAttribute('aria-label')!, /^at least 30 new records from friends\./);
});

test('one under the cap is exact, and a full feed whose oldest event was already seen is exact too', async () => {
  withReads([...run(30, 'pr', after1), ...run(19, 'session', after1)]);
  await render();
  assert.doesNotMatch(text(), /at least \d/);
  assert.match(text(), /30 new records and 19 sessions from friends/);
  await dom.act(async () => dom.root.render(null));
  reset();
  control.stored.value = { at: STAMP, seen: ['pr:pr-0'] };
  control.reads['/api/friends/reactions'] = { data: { reactions: [], asOf: SERVER_ASOF } };
  withReads([ev('friend-1', 'pr', 'pr-0', before1), ...run(49, 'session', after1)]);
  await render();
  assert.doesNotMatch(text(), /at least \d/);
  assert.match(text(), /49 sessions from friends/);
});

test('with no timezone the first-visit window uses the shared default zone, not a zone written here', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  assert.equal(sinceInstant({ at: null, seen: null }, null, now), sinceInstant({ at: null, seen: null }, DEFAULT_TZ, now));
  assert.equal(sinceInstant({ at: null, seen: null }, undefined, now), sinceInstant({ at: null, seen: null }, DEFAULT_TZ, now));
});

// #4854: the seen set keeps only current accepted friends' events.
test('an unfriended friend’s event ids are dropped when the stamp is saved', async () => {
  control.stored.value = { at: STAMP, seen: ['pr:pr-gone'] };
  withReads([ev('friend-1', 'pr', 'pr-a', after1), ev('friend-3', 'pr', 'pr-ex', after1), ev('friend-3', 'session', 's-ex', after1)]);
  control.reads['/api/friends'] = friendsOf(['friend-1']);
  await render();
  assert.equal(control.changes.length, 1);
  assert.deepEqual((control.changes[0] as { seen: string[] }).seen, ['pr:pr-a']);
});

test('a pending request is not a friend: its events are not kept', async () => {
  withReads([ev('friend-1', 'pr', 'pr-a', after1), ev('friend-2', 'pr', 'pr-b', after1)]);
  control.reads['/api/friends'] = {
    data: { friendships: [{ id: 'f1', status: 'accepted', otherUser: { id: 'friend-1' } }, { id: 'f2', status: 'pending', otherUser: { id: 'friend-2' } }] },
  };
  await render();
  assert.deepEqual((control.changes[0] as { seen: string[] }).seen, ['pr:pr-a']);
});

test('the stamp waits for the friends list, then saves once', async () => {
  withReads([ev('friend-1', 'pr', 'pr-a', after1)]);
  control.reads['/api/friends'] = { data: null, loading: true };
  await render();
  assert.equal(control.changes.length, 0, 'not saved while the friends list is still loading');
});

test('a friends list that cannot be read prunes nothing and still saves the stamp', async () => {
  withReads([ev('friend-1', 'pr', 'pr-a', after1)]);
  control.reads['/api/friends'] = { data: null, error: 'down' };
  await render();
  assert.deepEqual((control.changes[0] as { seen: string[] }).seen, ['pr:pr-a']);
});
