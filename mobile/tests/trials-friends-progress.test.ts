import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { TRIAL_IDS, trialById } from '../src/features/trials/registry.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { bestStreakText, currentStreakText, lastTrainedText, nameList, streakRows, weekCard, youLine } from '../src/features/trials/data/friends-progress.ts';
import { acceptedFriends, collectionCompare, friendLiftsSpec, liftPairs } from '../src/features/trials/data/friend-compare.ts';

// Made-up friends and numbers. 2026-12-16 is a Wednesday; its week starts Monday 2026-12-14.
const TZ = 'Australia/Sydney';
const TODAY = '2026-12-16';
const entry = (userId: string, displayName: string, weeklySessions: number, allTimeStreak: number, isSelf = false) => ({
  userId,
  displayName,
  avatar: null,
  isSelf,
  weeklySessions,
  weeklyStreak: 1,
  allTimeStreak,
});
const pr = (userId: string, exerciseName: string, occurredAt: string) => ({ type: 'pr', userId, occurredAt, payload: { exerciseName, weightKg: 100 } });
const done = (userId: string, occurredAt: string) => ({ type: 'achievement', userId, occurredAt, payload: { achievementName: 'Workout completed' } });

test('the four trials are registered, off by default, and own no saved view', () => {
  const screens = { 'friends-week': 'more-trial-friends-week', 'streak-watch': 'more-trial-streak-watch', 'collection-compare': 'more-trial-collection', 'lift-compare': 'more-trial-lifts' } as const;
  for (const [id, screen] of Object.entries(screens)) {
    assert.equal(trialById(id)?.screen, screen);
    assert.ok(TRIAL_IDS.includes(id as never));
    assert.equal(defaultTrialState()[id as keyof ReturnType<typeof defaultTrialState>].on, false);
    assert.deepEqual(TRIAL_VIEWS[id as keyof typeof TRIAL_VIEWS](), [], `${id} saves nothing a trial must forget`);
  }
});

test('friends’ week: most sessions, records this week only, longest streaks and your place, in plain words', () => {
  const entries = [
    entry('me', 'Me', 2, 4, true),
    entry('a', 'Ari', 3, 12),
    entry('b', 'Sam', 3, 5),
    entry('c', 'Lee', 0, 0),
  ];
  const events = [
    pr('a', 'Back Squat', '2026-12-15T01:00:00Z'),
    pr('a', 'Deadlift', '2026-12-14T20:00:00Z'), // Mon 15 Dec 07:00 in Sydney: this week
    pr('b', 'Bench Press', '2026-12-13T12:00:00Z'), // Sun 13 Dec 23:00 in Sydney: last week
    pr('c', '  ', '2026-12-15T01:00:00Z'), // no exercise name
    pr('me', 'Back Squat', '2026-12-15T01:00:00Z'), // not a friend
  ];
  const card = weekCard(entries, events, TODAY, TZ);
  assert.deepEqual(card.mostSessions, { names: ['Ari', 'Sam'], sessions: 3 });
  assert.deepEqual(card.records, [{ userId: 'a', name: 'Ari', count: 2 }]);
  assert.deepEqual(card.streaks.map((row) => row.name), ['Ari', 'Sam']);
  assert.deepEqual(card.you, { sessions: 2, place: 3, of: 3, tied: false });
  assert.equal(card.quiet, false);
  assert.equal(youLine(card.you), 'You: 2 sessions, 3rd of 3 this week');
  assert.equal(nameList(['Ari', 'Sam', 'Lee']), 'Ari, Sam and Lee');
});

test('friends’ week: a quiet week is one quiet line, and no session of yours is not a loss', () => {
  const card = weekCard([entry('me', 'Me', 0, 0, true), entry('a', 'Ari', 0, 3)], [], TODAY, TZ);
  assert.equal(card.quiet, true);
  assert.deepEqual(card.mostSessions.names, []);
  assert.equal(card.you, null);
  assert.equal(youLine(card.you), 'You have not trained yet this week.');
  assert.equal(youLine({ sessions: 1, place: 1, of: 1, tied: false }), 'You: 1 session this week');
  assert.equal(youLine({ sessions: 2, place: 1, of: 2, tied: true }), 'You: 2 sessions, level 1st of 2 this week');
});

test('streak watch: best streak from the leaderboard, last trained from the feed, unknown last and never "never"', () => {
  const entries = [entry('me', 'Me', 1, 9, true), entry('a', 'Ari', 3, 12), entry('b', 'Sam', 0, 5), entry('c', 'Lee', 0, 0)];
  const events = [
    done('a', '2026-12-15T01:00:00Z'),
    done('a', '2026-12-10T01:00:00Z'),
    done('b', '2026-12-16T00:30:00Z'), // 11:30 on 16 Dec in Sydney: today
    done('me', '2026-12-16T00:30:00Z'),
    { type: 'pr', userId: 'c', occurredAt: '2026-12-16T00:00:00Z', payload: { exerciseName: 'Deadlift' } },
  ];
  const rows = streakRows(entries, events, TODAY, TZ);
  assert.deepEqual(rows.map((row) => [row.name, row.daysAgo, row.bestDays]), [['Sam', 0, 5], ['Ari', 1, 12], ['Lee', null, 0]]);
  assert.equal(lastTrainedText(0), 'Trained today');
  assert.equal(lastTrainedText(1), 'Last trained yesterday');
  assert.equal(lastTrainedText(4), 'Last trained 4 days ago');
  assert.equal(lastTrainedText(null), 'No session in the recent feed');
  assert.equal(bestStreakText(12), 'Best streak 12 days');
  assert.equal(bestStreakText(0), 'No streak yet');
});

test('streak watch and friends’ week read the server’s current streak and last trained day when sent (#4635)', () => {
  const newer = (userId: string, name: string, current: number, last: string | null, best = 20) => ({
    ...entry(userId, name, 0, best), currentStreak: current, lastTrainedDate: last,
  });
  const entries = [entry('me', 'Me', 1, 9, true), newer('a', 'Ari', 4, '2026-12-15'), newer('b', 'Sam', 0, '2026-12-01', 30), newer('c', 'Lee', 0, null, 0)];
  // The feed is empty: a friend out of the recent feed is still known by the server's own date.
  const rows = streakRows(entries, [], TODAY, TZ);
  assert.deepEqual(rows.map((r) => [r.name, r.currentDays, r.daysAgo, r.neverTrained]), [['Ari', 4, 1, false], ['Sam', 0, 15, false], ['Lee', 0, null, true]]);
  assert.equal(currentStreakText(4), 'Current streak 4 days');
  assert.equal(currentStreakText(0), 'No current streak');
  assert.equal(lastTrainedText(null, true), 'Has not trained yet');
  const card = weekCard(entries, [], TODAY, TZ);
  assert.equal(card.streaksAreCurrent, true);
  assert.deepEqual(card.streaks.map((s) => [s.name, s.days]), [['Ari', 4]]);
});

test('an older server that sends neither field keeps best-streak and feed wording (#4635)', () => {
  const entries = [entry('me', 'Me', 1, 9, true), entry('a', 'Ari', 3, 12)];
  const rows = streakRows(entries, [done('a', '2026-12-15T01:00:00Z')], TODAY, TZ);
  assert.deepEqual([rows[0].currentDays, rows[0].daysAgo, rows[0].neverTrained], [null, 1, false]);
  const card = weekCard(entries, [], TODAY, TZ);
  assert.equal(card.streaksAreCurrent, false);
  assert.deepEqual(card.streaks.map((s) => s.days), [12]);
});

test('lift compare: only exercises you both log, each side’s stored estimate and day, never recomputed', () => {
  const mine = [
    { exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: '2026-11-02T08:00:00Z' },
    { exerciseName: 'Bench Press', estimated1rm: 90, achievedAt: '2026-10-02T08:00:00Z' },
    { exerciseName: 'Curl', estimated1rm: 0, achievedAt: '2026-10-02T08:00:00Z' },
  ];
  const theirs = [
    { exerciseName: ' back  squat ', estimated1rm: 150.5, achievedAt: '2026-12-01T08:00:00Z' },
    { exerciseName: 'Deadlift', estimated1rm: 200, achievedAt: '2026-12-01T08:00:00Z' },
    { exerciseName: 'Curl', estimated1rm: 30, achievedAt: '2026-12-01T08:00:00Z' },
  ];
  assert.deepEqual(liftPairs(mine, theirs, TZ), [
    { key: 'back squat', exercise: 'back squat', mineKg: 140, mineDay: '2026-11-02', theirKg: 150.5, theirDay: '2026-12-01' },
  ]);
  assert.deepEqual(liftPairs([], theirs, TZ), []);
});

test('the lifts answer is read as a name, an estimate and a date and nothing else, and is never saved', () => {
  const id = '00000000-0000-4000-8000-00000000000b';
  const spec = friendLiftsSpec(id);
  assert.equal(spec.path, `/api/friends/${id}/lifts`);
  assert.equal(spec.cache(), false, 'a friend’s lifts are held in memory only');
  const parsed = spec.schema.parse({
    lifts: [{ exerciseName: 'Back Squat', estimated1rm: 150, achievedAt: '2026-12-01T08:00:00Z', reps: 5, notes: 'x' }],
  });
  assert.deepEqual(Object.keys(parsed.lifts[0]).sort(), ['achievedAt', 'estimated1rm', 'exerciseName']);
  assert.throws(() => friendLiftsSpec('not-a-uuid'));
});

test('collection side by side: per category and for the trophy case, both, only you, only them', () => {
  const row = (id: string, name: string, category: string, unlocked: boolean) => ({ id, name, category, unlocked });
  const mine = [row('a1', 'First Lift', 'Workouts', true), row('a2', 'Century', 'Workouts', true), row('a3', 'Early Bird', 'Streaks', false)];
  const theirs = [row('a1', 'First Lift', 'Workouts', true), row('a3', 'Early Bird', 'Streaks', true), row('a2', 'Century', 'Workouts', false)];
  const result = collectionCompare(mine, theirs, ['a1', 'a2'], ['a1', 'a3']);
  const byCategory = Object.fromEntries(result.groups.map((group) => [group.category, group]));
  assert.deepEqual(byCategory['Workouts'], { category: 'Workouts', both: ['First Lift'], onlyMine: ['Century'], onlyTheirs: [] });
  assert.deepEqual(byCategory['Streaks'], { category: 'Streaks', both: [], onlyMine: [], onlyTheirs: ['Early Bird'] });
  assert.deepEqual(result.trophies, { both: ['First Lift'], onlyMine: ['Century'], onlyTheirs: ['Early Bird'] });
  // A trophy that is not unlocked is not shown.
  assert.deepEqual(collectionCompare(mine, theirs, ['a3'], []).trophies, { both: [], onlyMine: [], onlyTheirs: [] });
});

test('friends are the accepted ones, each once, A to Z', () => {
  const user = (id: string, displayName: string | null) => ({ id, displayName, name: null, avatar: null, friendCode: null, equippedTitle: null });
  const row = (id: string, status: 'accepted' | 'pending', other: ReturnType<typeof user>) => ({ id, requesterId: 'me', addresseeId: other.id, status, createdAt: '', updatedAt: '', otherUser: other });
  const rows = [row('1', 'accepted', user('z', 'Zed')), row('2', 'pending', user('p', 'Pat')), row('3', 'accepted', user('a', 'Ari')), row('4', 'accepted', user('a', 'Ari'))];
  assert.deepEqual(acceptedFriends(rows as never).map((friend) => friend.name), ['Ari', 'Zed']);
});

test('the profile sections are drawn only while their trial is on, and read nothing of their own while off', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/features/trials/components/FriendCompareSections.tsx'), 'utf8');
  assert.match(source, /useTrialGateQuiet\('collection-compare'\) === 'on' \?/);
  assert.match(source, /useTrialGateQuiet\('lift-compare'\) === 'on' \?/);
  assert.match(source, /theirs\.notFound\) return null/, 'a removed friend’s lifts disappear even from a held copy');
  assert.doesNotMatch(source, /useWorkoutResource\b/, 'reads go through the trial hook');
});

test('a failed comparison read has a plain sentence, and it names no gesture the profile lacks (#4713)', async () => {
  const { COMPARE_FAILED } = await import('../src/features/trials/data/friend-compare.ts');
  assert.match(COMPARE_FAILED, /^Couldn’t load the comparison\./);
  assert.doesNotMatch(COMPARE_FAILED, /pull/i);
});
