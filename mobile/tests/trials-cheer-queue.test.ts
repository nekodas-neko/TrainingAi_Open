import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import {
  CheerAll,
  cheerAllQuestion,
  cheerAllSummary,
  cheerQueue,
  itemSpoken,
  type QueueEvent,
} from '../src/features/trials/data/cheer-queue.ts';
import type { FriendReaction } from '../src/features/trials/data/friend-reactions.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';

const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T02:00:00.000Z'); // midday in Brisbane (UTC+10)
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
const event = (n: number, over: Partial<QueueEvent> = {}): QueueEvent => ({
  userId: 'friend-a',
  displayName: 'Ada Test',
  occurredAt: at(1),
  payload: { exerciseName: 'Squat' },
  eventKind: 'pr',
  eventId: id(n),
  ...over,
});
const given = (n: number, over: Partial<FriendReaction> = {}): FriendReaction => ({
  id: id(900 + n),
  eventKind: 'pr',
  eventId: id(n),
  kind: 'cheer',
  createdAt: at(0),
  direction: 'given',
  otherUserId: 'friend-a',
  otherName: 'Ada Test',
  event: { exerciseName: 'Squat', occurredAt: at(1) },
  ...over,
});
const queue = (events: QueueEvent[], reactions: FriendReaction[] = [], options = {}) =>
  cheerQueue(events, reactions, TODAY, TZ, { now: NOW, ...options });

test('a full history: newest first, the cheered ones taken out, and each row says what it is', () => {
  const events = [
    event(1, { occurredAt: at(5) }),
    event(2, { occurredAt: at(0.2), eventKind: 'session', payload: {}, userId: 'friend-b', displayName: 'Ben Test' }),
    event(3, { occurredAt: at(2) }),
    event(4, { occurredAt: at(3) }),
  ];
  const items = queue(events, [given(4)]);
  assert.deepEqual(items.map((i) => i.eventId), [id(2), id(3), id(1)]);
  assert.equal(items[0].what, 'Ben Test, finished workout');
  assert.equal(items[1].what, 'Ada Test, Squat record');
  assert.match(itemSpoken(items[1]), /^Ada Test, Squat record, .*ago$/);
});

test('a short history and an empty one', () => {
  assert.equal(queue([event(1)]).length, 1);
  assert.deepEqual(queue([]), []);
  assert.deepEqual(queue([event(1)], [given(1)]), [], 'a cheered event is not offered again');
});

test('only the last 7 local days count: day 6 is in, day 7 is out, and a future stamp is out', () => {
  assert.equal(queue([event(1, { occurredAt: '2026-12-09T15:00:00.000Z' })]).length, 1, '10 Dec 01:00 local is 5 days before... inside');
  assert.equal(queue([event(1, { occurredAt: '2026-12-09T00:30:00.000Z' })]).length, 1, '9 Dec local is day 6');
  assert.equal(queue([event(1, { occurredAt: '2026-12-08T13:59:00.000Z' })]).length, 0, '8 Dec 23:59 local is day 7: out');
  assert.equal(queue([event(1, { occurredAt: '2026-12-16T20:00:00.000Z' })]).length, 0, 'a day ahead is out');
  assert.equal(queue([event(1, { occurredAt: 'not a date' })]).length, 0);
});

test('an item with no event id, no kind or a bad id is hidden, and a cheer given on another event does not hide it', () => {
  const noId = { ...event(1), eventId: undefined };
  const noKind = { ...event(2), eventKind: undefined };
  assert.deepEqual(queue([noId, noKind, event(3, { eventId: 'not-a-uuid' })]), []);
  assert.equal(queue([event(5)], [given(5, { eventKind: 'session' }), given(6)]).length, 1, 'same id, other kind, is not the same event');
  assert.equal(queue([event(5)], [given(5, { direction: 'received' })]).length, 1, 'a cheer you received is not yours');
});

test('a removed friend drops out at once, your own events never show, and a repeat is shown once', () => {
  const events = [event(1), event(2, { userId: 'friend-b' }), event(3, { userId: 'me' }), event(1)];
  assert.deepEqual(queue(events, [], { friendIds: new Set(['friend-a']), selfId: 'me' }).map((i) => i.eventId), [id(1)]);
  assert.equal(queue(events, [], { selfId: 'me' }).length, 2, 'with the friends list unread, the feed is what the server sent');
});

test('the feed’s own name for a friend wins, then the event’s, then a plain word', () => {
  assert.equal(queue([event(1)], [], { names: { 'friend-a': 'Ada T.' } })[0].what, 'Ada T., Squat record');
  assert.equal(queue([event(1, { displayName: '  ' })])[0].what, 'A friend, Squat record');
  assert.equal(queue([event(1, { payload: {} })])[0].what, 'Ada Test, exercise record');
});

test('the confirm names the count and the summary says how many went', () => {
  assert.match(cheerAllQuestion(1), /^Send 1 cheer\?/);
  assert.match(cheerAllQuestion(8), /^Send 8 cheers\?/);
  assert.equal(cheerAllSummary({ sent: 8, of: 8, problem: null }), 'Sent 8 cheers.');
  assert.equal(cheerAllSummary({ sent: 1, of: 1, problem: null }), 'Sent 1 cheer.');
  assert.equal(
    cheerAllSummary({ sent: 3, of: 8, problem: 'Too many tries in a short time. Wait a minute, then try again. Nothing was changed.' }),
    'Sent 3 of 8 cheers. Too many tries in a short time. Wait a minute, then try again. The other 5 cheers were not sent.',
    'after some went, the batch does not claim nothing changed (#4798)',
  );
  assert.equal(cheerAllSummary({ sent: 0, of: 8, problem: 'Couldn’t send that. Nothing was changed.' }), 'Sent 0 of 8 cheers. Couldn’t send that. Nothing was changed.');
});

const items = () => queue([event(1), event(2, { occurredAt: at(2) }), event(3, { occurredAt: at(3) })]);

test('Cheer all sends one at a time, awaiting each, in queue order', async () => {
  const log: string[] = [];
  let inFlight = 0;
  let peak = 0;
  const all = new CheerAll(async (kind, eventId) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    log.push(`${kind}:${eventId}`);
    inFlight -= 1;
  });
  const result = await all.run(items());
  assert.deepEqual(result, { sent: 3, of: 3, problem: null });
  assert.equal(peak, 1, 'never two in flight');
  assert.deepEqual(log, [id(1), id(2), id(3)].map((x) => `pr:${x}`));
});

test('Cheer all stops at the first refusal and says how many went', async () => {
  const tried: string[] = [];
  const all = new CheerAll(async (_kind, eventId) => {
    tried.push(eventId);
    if (eventId === id(2)) throw new ApiError(429, undefined, undefined, undefined, true, 'slow down');
  });
  const result = await all.run(items());
  assert.deepEqual(tried, [id(1), id(2)], 'the third is never tried');
  assert.equal(result?.sent, 1);
  assert.equal(result?.of, 3);
  assert.match(result?.problem ?? '', /Too many tries/);
  assert.match(cheerAllSummary(result!), /^Sent 1 of 3 cheers\. Too many tries/);
});

test('a second tap while Cheer all runs sends nothing, and a repeat afterwards sends no cheer twice', async () => {
  const calls: string[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const all = new CheerAll(async (_kind, eventId) => {
    calls.push(eventId);
    await gate;
  });
  const first = all.run(items());
  assert.equal(all.busy, true);
  assert.equal(await all.run(items()), null, 'the second tap does nothing');
  release();
  assert.equal((await first)?.sent, 3);
  assert.equal(calls.length, 3, 'three cheers, not six');
  const again = await all.run(items());
  assert.deepEqual(again, { sent: 0, of: 0, problem: null }, 'a stale list tapped again sends nothing');
  assert.equal(calls.length, 3);
  assert.equal(all.busy, false);
});

test('a refusal leaves it ready to be run again, and the one that failed is tried again', async () => {
  let fail = true;
  const calls: string[] = [];
  const all = new CheerAll(async (_k, eventId) => {
    calls.push(eventId);
    if (eventId === id(2) && fail) throw new Error('Sign in before contacting TrainingAi.');
  });
  await all.run(items());
  fail = false;
  const result = await all.run(items());
  assert.deepEqual(result, { sent: 2, of: 2, problem: null });
  assert.deepEqual(calls, [id(1), id(2), id(2), id(3)]);
});

const dir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(dir, path), 'utf8');

test('it is a Trial in the hub, off by default, with its own sentence', () => {
  const trial = trialById('cheer-queue');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-cheer-queue');
  assert.ok(TRIALS.filter((t) => t.id === 'cheer-queue').length === 1);
  assert.deepEqual(TRIAL_VIEWS['cheer-queue'](), [{ path: '/api/friends/reactions' }], 'the list of your cheers is forgotten with it');
  assert.match(read('../../app/trial-screens.ts'), /'more-trial-cheer-queue': \(\) =>/);
});

test('there is no second write path: every cheer goes through FriendReactionActions.add', () => {
  for (const file of ['data/cheer-queue.ts', 'data/useCheerQueue.ts', 'screens/CheerQueueTrialScreen.tsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /\.write\(|\.post\(|\bfetch\(/, `${file} sends nothing itself`);
  }
  assert.match(read('data/useCheerQueue.ts'), /actions\.add\(/);
  assert.match(read('data/useCheerQueue.ts'), /new FriendReactionActions\(/);
  assert.match(read('screens/CheerQueueTrialScreen.tsx'), /useTrialResource\(feedSpec, gate\)/, 'the feed is read through the gate');
  assert.match(read('screens/CheerQueueTrialScreen.tsx'), /useTrialResource\(reactionsSpec, gate\)/);
  assert.match(read('screens/CheerQueueTrialScreen.tsx'), /useTrialGate\('cheer-queue'/);
});

test('cancel stops a running batch before its next cheer (#4798)', async () => {
  const sent: string[] = [];
  let release: () => void = () => {};
  const all = new CheerAll(async (_kind, eventId) => {
    sent.push(eventId);
    if (eventId === 'e1') await new Promise<void>((resolve) => (release = resolve));
  });
  const items = ['e1', 'e2', 'e3'].map((eventId) => ({ eventKind: 'record', eventId }) as never);
  const running = all.run(items);
  await new Promise((resolve) => setImmediate(resolve));
  all.cancel();
  release();
  const result = await running;
  assert.deepEqual(sent, ['e1'], 'nothing after the cancel');
  assert.equal(result?.stopped, true);
  assert.equal(result?.sent, 1);
  // A new run after a cancel goes on with what is left.
  const again = await all.run(items);
  assert.deepEqual(sent, ['e1', 'e2', 'e3']);
  assert.equal(again?.sent, 2);
});

test('the hook cancels on leaving the screen and on switch-off, and sets nothing after (#4798)', () => {
  const src = readFileSync(new URL('../src/features/trials/data/useCheerQueue.ts', import.meta.url), 'utf8');
  assert.match(src, /return \(\) => \{\s*mounted\.current = false;\s*run\?\.cancel\(\);/);
  assert.match(src, /if \(gate !== 'on'\) \{\s*all\.current\?\.cancel\(\);/);
  assert.match(src, /if \(!mounted\.current\) return;/);
});

test('a cheer whose event is gone is skipped and counted as not sent, and the rest go on (#4799)', async () => {
  const tried: string[] = [];
  const all = new CheerAll(async (_kind, eventId) => {
    tried.push(eventId);
    if (eventId === id(2)) throw new ApiError(404, undefined, undefined, undefined, false, 'not found');
  });
  const result = await all.run(items());
  assert.deepEqual(tried, [id(1), id(2), id(3)], 'the third is still tried');
  assert.deepEqual(result, { sent: 2, of: 3, problem: null, skipped: 1 });
  assert.equal(cheerAllSummary(result!), 'Sent 2 of 3 cheers. 1 cheer was no longer in your friend’s activity, so not sent.');
  // The gone one is not marked sent: a repeat sends only what was never sent, never the two that went.
  const again = await all.run(items());
  assert.deepEqual(tried.slice(3), [id(2)]);
  assert.equal(again?.sent, 0);
});

test('a refusal after a skipped one still stops the batch and reports both', async () => {
  const all = new CheerAll(async (_kind, eventId) => {
    if (eventId === id(1)) throw new ApiError(404, undefined, undefined, undefined, false, 'not found');
    if (eventId === id(2)) throw new ApiError(429, undefined, undefined, undefined, true, 'slow down');
  });
  const result = await all.run(items());
  assert.equal(result?.sent, 0);
  assert.equal(result?.skipped, 1);
  assert.match(result?.problem ?? '', /Too many tries/);
});

test('the confirm card closes when the list empties, and the hook has no unused callback (#4799)', () => {
  assert.match(read('screens/CheerQueueTrialScreen.tsx'), /if \(items\.length === 0\) setAsking\(false\)/);
  assert.match(read('screens/CheerQueueTrialScreen.tsx'), /cheerAllQuestion\(items\.length\)/, 'the count is the list as it is now');
  assert.doesNotMatch(read('data/cheer-queue.ts'), /onSent/);
});
