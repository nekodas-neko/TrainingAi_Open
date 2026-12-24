import assert from 'node:assert/strict';
import { updateTrial } from '../src/features/trials/data/trial-state.ts';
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
  FriendChallengeActions,
  challengeRefusalText,
  challengesSpec,
  daysLeftText,
  rematchInvitees,
  resultHeadline,
  teamNote,
  teamTwoNote,
  TEAM_TOTAL_VISIBILITY_NOTE,
  teamProgressText,
  teamSpoken,
  teamWeekSchema,
  scoreText,
  scoreboardSpec,
  type ChallengeRow,
  type ChallengeSummary,
} from '../src/features/trials/data/friend-challenges.ts';
import { TrainerRefusal } from '../src/features/trials/data/trainer-actions.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { sqliteFixture } from './storage-fixture.ts';

const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const ben = id(2);
const cal = id(3);
const refused = (status: number, message: string, busy = false) => {
  const error = new ApiError(status, undefined, undefined, undefined, true, message);
  error.busy = busy;
  return error;
};
const summary = (over: Partial<ChallengeSummary> = {}): ChallengeSummary => ({
  id: id(100), metric: 'sessions', mode: 'compete', target: null, startsOn: '2026-12-09', endsOn: '2026-12-15', myState: 'accepted', finished: false,
  creatorId: me, creatorName: 'Ada Test', isCreator: true, memberCount: 2, ...over,
});
const row = (userId: string, score: number | null, rank: number | null, over: Partial<ChallengeRow> = {}): ChallengeRow => ({
  userId, name: userId === me ? 'Ada Test' : 'Ben Test', isMe: userId === me, state: 'accepted', score, rank, ...over,
});

/** A small stand-in for the challenge routes, answering as the real ones do. */
function fixture() {
  const state = {
    list: [summary()] as ChallengeSummary[],
    requests: [] as { method: string; path: string; body: unknown; query?: Record<string, string> }[],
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
    get: async (path, query) => {
      state.requests.push({ method: 'GET', path, body: undefined, query });
      return query?.id
        ? { challenge: state.list[0], rows: [row(me, 3, 1), row(ben, 2, 2)], asOf: '2026-12-12T02:00:00.000Z' }
        : { challenges: state.list, asOf: '2026-12-12T02:00:00.000Z' };
    },
    post: async (path, body) => {
      state.requests.push({ method: 'POST', path, body });
      if (state.fail) throw state.fail;
      if (path.endsWith('/cancel')) state.list = [];
      if (path === '/api/friends/challenges') state.list = [...state.list, summary({ id: id(101) })];
      if (state.failAfter) throw state.failAfter;
      return { id: id(101), ok: true };
    },
    put: async () => ({}),
  } as AccountConnection;
  const resources = new WorkoutResources(storage, connection);
  return { resources, state, actions: new FriendChallengeActions(resources) };
}
const writes = (f: ReturnType<typeof fixture>) => f.state.requests.filter((r) => r.method !== 'GET');

test('the trial is listed, starts off, and its screen is the one App opens', () => {
  const trial = trialById('challenges');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-challenges');
  assert.ok(TRIALS.some((t) => t.id === 'challenges'));
  const state = defaultTrialState();
  assert.equal(state.challenges.on, false);
  assert.equal(trialMayRead(trialGate(state, 'challenges')), false, 'off asks for nothing');
  assert.match(readFileSync(join(import.meta.dirname, '../src/app/trial-screens.ts'), 'utf8'), /'more-trial-challenges': \(\) =>/);
});

test('a challenge is started with a measure and friends only, never a figure, a date or a timezone', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  await f.actions.create('volume', [ben, cal]);
  assert.deepEqual(writes(f).map((r) => [r.method, r.path, r.body]), [
    ['POST', '/api/friends/challenges', { metric: 'volume', inviteeIds: [ben, cal] }],
  ]);
  assert.equal(f.resources.state(challengesSpec).data!.challenges.length, 2, 'the list shows what the server now holds');
});

test('accept, decline and leave post to the challenge’s own path with no body', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  await f.actions.accept(id(100));
  await f.actions.decline(id(100));
  await f.actions.leave(id(100));
  await f.actions.cancel(id(100));
  assert.deepEqual(writes(f).map((r) => [r.method, r.path, r.body]), [
    ['POST', `/api/friends/challenges/${id(100)}/accept`, undefined],
    ['POST', `/api/friends/challenges/${id(100)}/decline`, undefined],
    ['POST', `/api/friends/challenges/${id(100)}/leave`, undefined],
    ['POST', `/api/friends/challenges/${id(100)}/cancel`, undefined],
  ]);
});

test('bad input is refused before anything is sent', async () => {
  const f = fixture();
  await assert.rejects(f.actions.create('sessions', []), TrainerRefusal);
  await assert.rejects(f.actions.create('sessions', [ben, ben]), TrainerRefusal);
  await assert.rejects(f.actions.create('sessions', [ben, cal, id(4), id(5), id(6)]), TrainerRefusal);
  await assert.rejects(f.actions.create('sessions', ['not-an-id']), TrainerRefusal);
  await assert.rejects(f.actions.accept('../friends'), TrainerRefusal);
  assert.equal(writes(f).length, 0);
});

test('every refusal has its own plain words and says nothing was changed; an unclear failure says so', () => {
  const cases: [unknown, 'create' | 'accept' | 'decline' | 'leave' | 'cancel', RegExp][] = [
    [refused(404, 'Challenge not found'), 'create', /no longer a friend.*Nothing was changed/],
    [refused(404, 'Challenge not found'), 'accept', /isn’t there any more.*Nothing was changed/],
    [refused(409, 'One of those friends can’t take another challenge right now.'), 'create', /can’t take another challenge.*Nothing was changed/],
    [refused(404, 'Challenge not found'), 'cancel', /isn’t there any more.*Nothing was changed/],
    [refused(409, 'Too many'), 'create', /most challenges running.*Nothing was changed/],
    [refused(429, 'Too many requests'), 'accept', /Too many tries.*Nothing was changed/],
    [refused(401, 'Unauthorized'), 'leave', /sign-in has run out/],
    [refused(409, 'busy', true), 'create', /server was busy/],
    [refused(400, 'Invalid body'), 'create', /Couldn’t do that. Nothing was changed/],
    [refused(500, 'oops'), 'create', /may have gone through/],
    [new TypeError('Network request failed'), 'accept', /Couldn’t confirm that went through/],
  ];
  for (const [failure, act, words] of cases) assert.match(challengeRefusalText(failure, act), words);
});

test('a refusal leaves the list as it was; a failure that may have gone through reads the list again', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  f.state.fail = refused(404, 'Challenge not found');
  await assert.rejects(f.actions.create('sessions', [ben]));
  assert.equal(f.resources.state(challengesSpec).data!.challenges.length, 1, 'nothing shown that was not done');
  const readsBefore = f.state.requests.filter((r) => r.method === 'GET').length;
  f.state.fail = null;
  f.state.failAfter = refused(500, 'dropped after the server committed');
  await assert.rejects(f.actions.create('sessions', [ben]));
  assert.ok(f.state.requests.filter((r) => r.method === 'GET').length > readsBefore, 'it asked the server what is true');
  assert.equal(f.resources.state(challengesSpec).data!.challenges.length, 2, 'and now shows the challenge the server holds');
});

test('cancelling refreshes the list to show what the server now holds', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  assert.equal(f.resources.state(challengesSpec).data!.challenges.length, 1);
  await f.actions.cancel(id(100));
  assert.equal(f.resources.state(challengesSpec).data!.challenges.length, 0, 'the cancelled challenge is gone from the list');
  await assert.rejects(f.actions.cancel('../friends'), TrainerRefusal);
  f.state.fail = refused(404, 'Challenge not found');
  await assert.rejects(f.actions.cancel(id(100)));
  assert.equal(writes(f).length, 2, 'a bad id sent nothing; a refused cancel was sent once');
});

test('one write at a time', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  const first = f.actions.accept(id(100));
  await assert.rejects(f.actions.decline(id(100)), TrainerRefusal);
  await first;
  assert.equal(writes(f).length, 1);
});

test('what each figure, headline and clock says', () => {
  assert.equal(scoreText('sessions', 3), '3 workouts');
  assert.equal(scoreText('sessions', 1), '1 workout');
  assert.equal(scoreText('volume', 12345), '12,345 kg');
  assert.equal(scoreText('sessions', null), 'Not joined yet');
  assert.equal(daysLeftText('2026-12-15', '2026-12-12'), '3 days left');
  assert.equal(daysLeftText('2026-12-15', '2026-12-15'), 'Last day');
  assert.equal(daysLeftText('2026-12-15', '2026-12-16'), 'Ended');
  assert.equal(resultHeadline([row(me, 3, 1), row(ben, 2, 2)]), 'You won');
  assert.equal(resultHeadline([row(me, 2, 2), row(ben, 3, 1)]), 'You came 2nd');
  assert.equal(resultHeadline([row(me, 3, 1), row(ben, 3, 1)]), 'Tied for first');
  assert.equal(resultHeadline([row(me, 0, 1)]), 'Challenge over', 'alone on the board, nobody to beat');
});

test('a rematch invites everyone left on the board but you, up to four', () => {
  assert.deepEqual(rematchInvitees([row(me, 3, 1), row(ben, 2, 2), row(cal, null, null, { state: 'invited', name: 'Cal' })]), [ben, cal]);
  const many = [row(me, 9, 1), ...[2, 3, 4, 5, 6].map((n) => row(id(n), 1, 2))];
  assert.equal(rematchInvitees(many).length, 4);
});

test('the scoreboard is a read of the same path as the list, told apart by its query', () => {
  assert.equal(scoreboardSpec(id(100)).path, challengesSpec.path);
  assert.deepEqual(scoreboardSpec(id(100)).query, { id: id(100) });
});

test('turning the trial off forgets the list and every saved scoreboard, and leaves other friends’ views', async (t) => {
  const views = TRIAL_VIEWS.challenges();
  assert.ok(views.every((view) => view.path === '/api/friends/challenges'));
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string, query?: Record<string, string>) =>
      path === '/api/friends/feed'
        ? { users: {}, events: [] }
        : query?.id
          ? { challenge: summary(), rows: [row(me, 1, 1)], asOf: '2026-12-12T02:00:00.000Z' }
          : { challenges: [summary()], asOf: '2026-12-12T02:00:00.000Z' },
    post: async () => ({}),
    put: async () => ({}),
  };
  await updateTrial(storage, 'challenges', { on: true });
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  const { feedSpec } = await import('../src/features/social/data/models.ts');
  await resources.load(challengesSpec);
  await resources.load(scoreboardSpec(id(100)));
  await resources.load(scoreboardSpec(id(101)));
  await resources.load(feedSpec);
  const saved = async (path: string) => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes(`"${path}"`));
  assert.equal((await saved('/api/friends/challenges')).length, 3);
  await forgetTrialViews(resources, 'challenges');
  assert.deepEqual(await saved('/api/friends/challenges'), [], 'the list and each scoreboard go, from the disk copy as well');
  assert.equal((await saved('/api/friends/feed')).length, 1, 'Community’s feed stays');
});

test('the screen, the cards and the start sheet read only through the trial’s gate; the friend row is unchanged when off', () => {
  const src = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
  const cards = src('features/trials/components/ChallengeCards.tsx');
  assert.match(cards, /useTrialResource\(scoreboardSpec\(challenge\.id\), gate\)/, 'the scoreboard asks only while the trial is on');
  assert.doesNotMatch(cards, /useWorkoutResource\b|usePassiveResource/);
  const hook = src('features/trials/data/useFriendChallenges.ts');
  assert.doesNotMatch(hook, /useWorkoutResource\b|usePassiveResource/, 'the writes hook reads nothing');
  const sheet = src('features/social/components/ManageFriendsSheet.tsx');
  assert.match(sheet, /useTrialSurfaceGate\('challenges'\) === 'on'/, 'it follows the same switch and records nothing');
  assert.match(sheet, /\{challengesOn && \(\s*<IconButton\s+icon="swords"/, 'a challenge button only with the trial on');
  assert.match(sheet, /\{challengesOn && \(\s*<StartChallengeSheet/, 'and its sheet only with the trial on');
  const start = src('features/trials/components/StartChallengeSheet.tsx');
  assert.doesNotMatch(start, /score|timezone|startsOn|endsOn/i, 'the start sheet sends no figure, date or timezone');
});

test('a summary whose creator is no longer a friend arrives without an id and reads "A friend"', async () => {
  const { challengeSummarySchema } = await import('../src/features/trials/data/friend-challenges.ts');
  const parsed = challengeSummarySchema.parse(summary({ creatorId: null, creatorName: 'A friend', isCreator: false }));
  assert.equal(parsed.creatorId, null);
  assert.equal(parsed.creatorName, 'A friend');
});

test('Decline, Leave and Rematch each open a confirm sheet and act only from its confirm button (#4713)', () => {
  const cards = readFileSync(join(import.meta.dirname, '../src/features/trials/components/ChallengeCards.tsx'), 'utf8');
  assert.match(cards, /title="Decline"[^>]*onPress=\{\(\) => setDeclining\(true\)\}/, 'Decline only opens the sheet');
  assert.match(cards, /title="Leave challenge"[^>]*onPress=\{\(\) => setLeaving\(true\)\}/, 'Leave only opens the sheet');
  assert.match(cards, /title="Rematch"[\s\S]*?onPress=\{\(\) => setRematching\(true\)\}/, 'Rematch only opens the sheet');
  assert.equal((cards.match(/controls\.onDecline\(/g) ?? []).length, 1);
  assert.equal((cards.match(/controls\.onLeave\(/g) ?? []).length, 1);
  assert.equal((cards.match(/controls\.onRematch\(/g) ?? []).length, 1);
  for (const call of ['onConfirm={() => controls.onDecline(', 'onConfirm={() => controls.onLeave(', 'onConfirm={() => controls.onRematch(']) {
    assert.ok(cards.includes(call), `${call} is wired to a confirm`);
  }
  assert.match(cards, /Leave this challenge\?/);
  assert.match(cards, /Your score stops counting/);
  assert.match(cards, /Decline this challenge\?/);
  assert.match(cards, /Start a rematch with the same friends\?/);
  assert.match(cards, /They’ll get an invite/);
  assert.match(cards, /cancelLabel="Keep it"/);
});

test('the challenge picker says why rows are dimmed at three friends, spoken and in one visible line', () => {
  const sheet = readFileSync(join(import.meta.dirname, '../src/features/trials/components/StartChallengeSheet.tsx'), 'utf8');
  assert.match(sheet, /Up to \$\{limit\} friends per \$\{team \? 'team week' : 'challenge'\}/);
  assert.match(sheet, /const limit = team \? TEAM_WEEK_MAX_INVITEES : CHALLENGE_MAX_MEMBERS - 1/);
  assert.match(sheet, /disabledHint=\{!on && full \? limitText : ''\}/, 'dimmed rows speak the reason');
  assert.match(sheet, /\{full && \(\s*<AppText variant="caption" tone="muted">\s*\{limitText\}/, 'and one muted line shows only at the limit');
  const row = readFileSync(join(import.meta.dirname, '../src/shared/ui/ListRow.tsx'), 'utf8');
  assert.match(row, /disabled \? disabledHint \|\| undefined/);
});

// Team week (#4718): a shared target, answered as a group total.
const week = (over: Record<string, unknown> = {}) => ({
  challenge: summary({ mode: 'team', target: 12 }), total: 3, target: 12, reached: false, daysLeft: 5, memberCount: 3,
  asOf: '2026-12-12T02:00:00.000Z', ...over,
});

test('a team week is started with its mode and target, and a compete challenge is sent exactly as before', async () => {
  const f = fixture();
  await f.resources.load(challengesSpec);
  await f.actions.create('sessions', [ben], { target: 12 });
  await f.actions.create('volume', [ben, cal]);
  assert.deepEqual(writes(f).map((r) => r.body), [
    { metric: 'sessions', mode: 'team', target: 12, inviteeIds: [ben] },
    { metric: 'volume', inviteeIds: [ben, cal] },
  ]);
});

test('a team week with a bad target or a fourth friend is refused before anything is sent', async () => {
  const f = fixture();
  for (const target of [0, -1, 1.5, 201]) await assert.rejects(f.actions.create('sessions', [ben], { target }), TrainerRefusal);
  await assert.rejects(f.actions.create('volume', [ben], { target: 2_000_001 }), TrainerRefusal);
  await assert.rejects(f.actions.create('sessions', [ben, cal, id(4), id(5)], { target: 12 }), TrainerRefusal);
  assert.equal(writes(f).length, 0);
});

test('the team week answer has no row for any person, and a list from an older server reads as compete', () => {
  assert.ok(teamWeekSchema.safeParse(week()).success);
  const parsed = teamWeekSchema.parse(week({ rows: [row(ben, 5, 1)], name: 'Ben Test' }));
  assert.equal('rows' in parsed, false, 'a stray row is dropped, never carried to the screen');
  assert.equal(JSON.stringify(parsed).includes('Ben Test'), false);
  const old = { ...summary(), mode: undefined, target: undefined };
  const read = challengesSpec.schema.parse({ challenges: [old], asOf: 'x' }).challenges[0];
  assert.deepEqual([read.mode, read.target], ['compete', null]);
});

test('the scoreboard path accepts either answer', async () => {
  const f = fixture();
  const spec = scoreboardSpec(id(100));
  assert.ok(spec.schema.safeParse({ challenge: summary(), rows: [row(me, 3, 1)], asOf: 'x' }).success);
  assert.ok(spec.schema.safeParse(week()).success);
  assert.equal(spec.schema.safeParse({ challenge: summary() }).success, false);
  void f;
});

test('team week words: N of M sessions or kg, days left, Reached, and a spoken summary with no person in it', () => {
  assert.equal(teamProgressText('sessions', 3, 12), '3 of 12 sessions');
  assert.equal(teamProgressText('sessions', 0, 1), '0 of 1 session');
  assert.equal(teamProgressText('volume', 800, 4000), '800 of 4,000 kg');
  assert.equal(teamTwoNote({ memberCount: 2 }), 'With two of you, each can work out the other’s total.');
  assert.equal(teamTwoNote({ memberCount: 3 }), null);
  assert.equal(teamNote({ reached: false, daysLeft: 5 }, false), '5 days left');
  assert.equal(teamNote({ reached: false, daysLeft: 1 }, false), 'Last day');
  assert.equal(teamNote({ reached: true, daysLeft: 2 }, false), 'Reached');
  assert.equal(teamNote({ reached: true, daysLeft: 0 }, true), 'Reached');
  assert.equal(teamNote({ reached: false, daysLeft: 0 }, true), 'Finished');
  assert.equal(teamSpoken('sessions', week(), false), 'Team week, 3 people. 3 of 12 sessions. 5 days left.');
  assert.equal(teamSpoken('sessions', week({ total: 12, reached: true }), false), 'Team week, 3 people. 12 of 12 sessions. Target reached.');
  assert.equal(teamSpoken('sessions', week({ daysLeft: 0 }), true), 'Team week, 3 people. 3 of 12 sessions. Ended without reaching the target.');
});

test('the team week card draws one bar and no ranking, and the start sheet asks compete or team', () => {
  const dir = join(import.meta.dirname, '../src/features/trials/components');
  const cards = readFileSync(join(dir, 'ChallengeCards.tsx'), 'utf8');
  const team = cards.slice(cards.indexOf('{week ? ('), cards.indexOf(') : board.data ? ('));
  assert.match(team, /ProgressBar value=\{week\.total \/ week\.target\}/);
  assert.match(team, /accessibilityLabel=\{teamSpoken\(/);
  assert.doesNotMatch(team, /Rows|rank|row\.|name/, 'the team week branch names no one and ranks no one');
  const sheet = readFileSync(join(dir, 'StartChallengeSheet.tsx'), 'utf8');
  assert.match(sheet, /Compete or team\?/);
  assert.match(sheet, /useState<ChallengeMode>\('compete'\)/, 'compete is the default');
  assert.match(sheet, /TEAM_WEEK_MAX_INVITEES/);
});

test('the team start sheet caption says that with two people each can work out the other\u2019s total', () => {
  const sheet = readFileSync(new URL('../src/features/trials/components/StartChallengeSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /With two of you, each can work out the other’s total\./);
  assert.match(sheet, /training counts from the moment someone says yes/);
});

// #4744: said where people join and where a team week is made, not only on the card afterwards.
test('team week invite and start sheet both say everyone sees the total, and what that means for two', () => {
  assert.equal(
    TEAM_TOTAL_VISIBILITY_NOTE,
    'Everyone in the week sees the team total. In a team of two, that shows each of you the other’s total.',
  );
  const dir = join(import.meta.dirname, '../src/features/trials/components');
  assert.match(readFileSync(join(dir, 'StartChallengeSheet.tsx'), 'utf8'), /\{team && .*TEAM_TOTAL_VISIBILITY_NOTE/);
  assert.match(readFileSync(join(dir, 'ChallengeCards.tsx'), 'utf8'), /mode === 'team' && .*TEAM_TOTAL_VISIBILITY_NOTE/);
});
