import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState, trialGate, trialMayRead } from '../src/features/trials/data/trial-state.ts';
import {
  FriendReactionActions,
  myCheer,
  reactionRefusalText,
  reactionsSpec,
  receivedLine,
  receivedReactions,
  friendsTabSpoken,
  unseenLabel,
  unseenSpec,
  type FriendReaction,
} from '../src/features/trials/data/friend-reactions.ts';
import { TrainerRefusal } from '../src/features/trials/data/trainer-actions.ts';
import { feedSpec } from '../src/features/social/data/models.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { sqliteFixture } from './storage-fixture.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const ben = id(2);
const refused = (status: number, message: string, busy = false) => {
  const error = new ApiError(status, undefined, undefined, undefined, true, message);
  error.busy = busy;
  return error;
};
const react = (n: number, direction: 'received' | 'given', over: Partial<FriendReaction> = {}): FriendReaction => ({
  id: id(100 + n),
  eventKind: 'pr',
  eventId: id(200 + n),
  kind: 'cheer',
  createdAt: '2026-12-12T01:00:00.000Z',
  direction,
  otherUserId: ben,
  otherName: 'Ben Test',
  event: { exerciseName: 'Squat', occurredAt: '2026-12-11T01:00:00.000Z' },
  ...over,
});

/** A small stand-in for the reaction routes, answering as the real ones do. */
function fixture() {
  const state = {
    rows: [] as FriendReaction[],
    requests: [] as { method: string; path: string; body: unknown }[],
    fail: null as unknown,
    failAfter: null as unknown,
  };
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
  };
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: me,
    timezone: 'Australia/Brisbane',
    get: async (path) => {
      state.requests.push({ method: 'GET', path, body: undefined });
      return { reactions: state.rows, asOf: '2026-12-12T02:00:00.000Z' };
    },
    post: async (path, body) => {
      state.requests.push({ method: 'POST', path, body });
      if (state.fail) throw state.fail;
      const sent = body as { eventKind: 'pr' | 'session'; eventId: string; kind: 'cheer' };
      state.rows = [...state.rows, react(state.rows.length + 1, 'given', { eventKind: sent.eventKind, eventId: sent.eventId })];
      if (state.failAfter) throw state.failAfter;
      return { reaction: { id: state.rows.at(-1)!.id } };
    },
    delete: async (path, body) => {
      state.requests.push({ method: 'DELETE', path, body });
      if (state.fail) throw state.fail;
      state.rows = state.rows.filter((row) => !path.endsWith(row.id));
      return { ok: true };
    },
  } as AccountConnection;
  const resources = new WorkoutResources(storage, connection);
  return { resources, state, actions: new FriendReactionActions(resources) };
}
const writes = (f: ReturnType<typeof fixture>) => f.state.requests.filter((r) => r.method !== 'GET');

test('the trial is listed, starts off, and its screen is the one App opens', () => {
  const trial = trialById('friends-reactions');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-reactions');
  assert.ok(TRIALS.some((t) => t.id === 'friends-reactions'));
  const state = defaultTrialState();
  assert.equal(state['friends-reactions'].on, false);
  assert.equal(trialMayRead(trialGate(state, 'friends-reactions')), false, 'off asks for nothing');
  assert.match(readFileSync(join(import.meta.dirname, '../src/app/trial-screens.ts'), 'utf8'), /'more-trial-reactions': \(\) =>/);
});

test('a cheer is shown only for your own live cheer on that event', () => {
  const rows = [react(1, 'given'), react(2, 'received', { eventId: id(201) }), react(3, 'given', { kind: 'fire', eventId: id(203) })];
  assert.equal(myCheer(rows, 'pr', id(201))?.id, id(101), 'a cheer you gave');
  assert.equal(myCheer(rows, 'session', id(201)), null, 'the same id as another kind of event is not it');
  assert.equal(myCheer(rows, 'pr', id(202)), null);
  assert.equal(myCheer(rows, 'pr', id(203)), null, 'another kind of reaction is not the cheer');
  assert.deepEqual(receivedReactions(rows).map((r) => r.id), [id(102)], 'what others gave you');
});

test('what a received reaction says, and the count on Friends', () => {
  assert.equal(receivedLine(react(1, 'received')), 'Ben Test cheered your Squat record');
  assert.equal(receivedLine(react(2, 'received', { eventKind: 'session' })), 'Ben Test cheered your finished workout');
  assert.equal(receivedLine(react(3, 'received', { event: { exerciseName: null, occurredAt: '2026-12-11T01:00:00.000Z' } })), 'Ben Test cheered your exercise record');
  assert.deepEqual([0, 1, 7, 99, 100, 4000].map(unseenLabel), ['', '1', '7', '99', '99+', '99+']);
});

test('cheering sends the event and the kind and nothing else, then shows the cheer', async () => {
  const f = fixture();
  await f.resources.load(reactionsSpec);
  await f.actions.add('pr', id(201));
  assert.deepEqual(writes(f).map((r) => [r.method, r.path, r.body]), [
    ['POST', '/api/friends/reactions', { eventKind: 'pr', eventId: id(201), kind: 'cheer' }],
  ]);
  const saved = f.resources.state(reactionsSpec).data!;
  assert.ok(myCheer(saved.reactions, 'pr', id(201)));
  assert.ok(!JSON.stringify(writes(f)[0].body).includes(ben), 'no user is named: the server finds the owner');
});

test('taking a cheer back deletes that reaction by its own id', async () => {
  const f = fixture();
  f.state.rows = [react(1, 'given')];
  await f.resources.load(reactionsSpec);
  await f.actions.remove(id(101));
  assert.deepEqual(writes(f).map((r) => [r.method, r.path]), [['DELETE', `/api/friends/reactions/${id(101)}`]]);
  assert.equal(myCheer(f.resources.state(reactionsSpec).data!.reactions, 'pr', id(201)), null);
});

test('an id that is not a uuid, or a kind the phone does not offer, is refused before anything is sent', async () => {
  const f = fixture();
  await assert.rejects(f.actions.add('pr', 'not-an-id'), TrainerRefusal);
  await assert.rejects(f.actions.remove('../friends'), TrainerRefusal);
  assert.equal(writes(f).length, 0);
});

test('every refusal has its own plain words and says nothing was changed; an unclear failure says so', async () => {
  const cases: [unknown, 'add' | 'remove', RegExp][] = [
    [refused(404, 'Event not found'), 'add', /no longer in your friend’s activity.*Nothing was changed/],
    [refused(404, 'Reaction not found'), 'remove', /already gone.*Nothing was changed/],
    [refused(429, 'Too many requests'), 'add', /Too many tries.*Nothing was changed/],
    [refused(401, 'Unauthorized'), 'add', /sign-in has run out/],
    [refused(409, 'busy', true), 'add', /server was busy/],
    [refused(400, 'Invalid body'), 'add', /Couldn’t send that. Nothing was changed/],
    [refused(500, 'oops'), 'add', /Couldn’t confirm that went through/],
    [new TypeError('Network request failed'), 'add', /Couldn’t confirm that went through/],
  ];
  for (const [failure, act, words] of cases) assert.match(reactionRefusalText(failure, act), words);
});

test('a refusal leaves the list as it was; a failure that may have gone through reads the list again', async () => {
  const f = fixture();
  await f.resources.load(reactionsSpec);
  f.state.fail = refused(404, 'Event not found');
  await assert.rejects(f.actions.add('pr', id(201)));
  assert.equal(f.resources.state(reactionsSpec).data!.reactions.length, 0, 'nothing shown that was not done');
  const readsBefore = f.state.requests.filter((r) => r.method === 'GET').length;
  f.state.fail = null;
  f.state.failAfter = refused(500, 'dropped after the server committed');
  await assert.rejects(f.actions.add('pr', id(201)));
  assert.ok(f.state.requests.filter((r) => r.method === 'GET').length > readsBefore, 'it asked the server what is true');
  assert.ok(myCheer(f.resources.state(reactionsSpec).data!.reactions, 'pr', id(201)), 'and now shows the cheer the server holds');
});

test('one write at a time', async () => {
  const f = fixture();
  await f.resources.load(reactionsSpec);
  const first = f.actions.add('pr', id(201));
  await assert.rejects(f.actions.add('pr', id(202)), TrainerRefusal);
  await first;
  assert.equal(writes(f).length, 1);
});

test('the Friends activity feed schema accepts a server with and without the event ids', () => {
  const event = { type: 'pr', userId: ben, displayName: 'Ben Test', avatar: null, equippedTitle: null, occurredAt: '2026-12-11T01:00:00.000Z', payload: { exerciseName: 'Squat' } };
  const parsed = feedSpec.schema.parse({ users: {}, events: [event, { ...event, eventKind: 'pr', eventId: id(201) }] });
  assert.equal(parsed.events[0].eventId, undefined, 'an older server');
  assert.equal(parsed.events[1].eventId, id(201));
});

test('turning the trial off forgets the list and every saved count, and leaves the feed Community reads', async (t) => {
  const views = TRIAL_VIEWS['friends-reactions']();
  assert.ok(views.some((view) => view.path === '/api/friends/reactions'));
  assert.ok(!views.some((view) => view.path === '/api/friends/feed'), 'the feed is Community’s, not the trial’s');
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) =>
      path === '/api/friends/feed' ? { users: {}, events: [] } : path.endsWith('/unseen') ? { count: 3 } : { reactions: [], asOf: '2026-12-12T02:00:00.000Z' },
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  await resources.load(reactionsSpec);
  // One saved count for each place the person had looked up to, whichever it was.
  await resources.load(unseenSpec(null));
  await resources.load(unseenSpec('2026-12-10T00:00:00.000Z'));
  await resources.load(unseenSpec('2026-12-11T00:00:00.000Z'));
  await resources.load(feedSpec);
  const saved = async (path: string) => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes(`"${path}"`));
  assert.equal((await saved('/api/friends/reactions/unseen')).length, 3);
  await forgetTrialViews(resources, 'friends-reactions');
  assert.deepEqual(await saved('/api/friends/reactions'), [], 'the list goes');
  assert.deepEqual(await saved('/api/friends/reactions/unseen'), [], 'and every saved count, whatever its cursor');
  assert.equal((await saved('/api/friends/feed')).length, 1, 'Community’s feed stays');
});

test('the controls and the count read only through the trial’s gate, and the feed rows are unchanged when it is off', () => {
  const src = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
  const hook = src('features/trials/data/useFriendReactions.ts');
  assert.match(hook, /useTrialResource\(reactionsSpec, gate\)/, 'the list asks only while the trial is on');
  assert.match(hook, /useTrialResource\(unseenSpec\(seenAt \?\? null\), readable\)/, 'the count too, and only once the cursor is read');
  assert.match(hook, /trialMayRead\(readable\) \? \(unseen\.data\?\.count \?\? 0\) : 0/, 'off, the count is none');
  const panel = src('features/social/components/FriendsPanel.tsx');
  assert.match(panel, /reactions\.on && event\.eventKind && event\.eventId/, 'a control only with the trial on and an event the server named');
  assert.match(panel, /if \(!target\) return <Fragment key=\{key\}>\{row\}<\/Fragment>/, 'with it off the row is the one it always was');
  assert.match(panel, /borderBottomWidth: 1,\s*borderBottomColor: theme\.colors\.border,\s*paddingVertical: theme\.spacing\.md,/, 'the original row style is kept for that case');
  // The control is a sibling of the row's button, never inside it.
  const control = panel.indexOf('<IconButton');
  const rowButton = panel.indexOf('</Pressable>');
  assert.ok(rowButton > 0 && control > rowButton, 'the cheer button is not nested in the row’s button');
  assert.match(src('features/settings/screens/MoreScreen.tsx'), /useUnseenReactions\(useTrialGateQuiet\('friends-reactions'\)\)/);
});

test('the Friends tab is spoken with what the count means (#4713)', () => {
  assert.equal(friendsTabSpoken(0), 'Friends');
  assert.equal(friendsTabSpoken(1), 'Friends, 1 new reaction');
  assert.equal(friendsTabSpoken(3), 'Friends, 3 new reactions');
  assert.equal(friendsTabSpoken(250), 'Friends, over 99 new reactions');
});

test('the switch-off line is true: it keeps the time you last looked, so it does not say everything is cleared (#4924)', async () => {
  const { switchOffNoteFor, SWITCH_OFF_NOTE } = await import('../src/features/trials/data/trial-switch.ts');
  assert.match(readFileSync(join(import.meta.dirname, '../src/features/trials/data/useFriendReactions.ts'), 'utf8'), /REACTIONS_SEEN_KEY = 'trials\.friend-reactions-seen\.v1'/, 'the phone keeps a seen-up-to time under its own key');
  assert.notEqual(switchOffNoteFor('friends-reactions'), SWITCH_OFF_NOTE);
  assert.match(switchOffNoteFor('friends-reactions'), /keeps the time you last looked/);
});
