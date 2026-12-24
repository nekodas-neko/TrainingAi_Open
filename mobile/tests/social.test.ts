import test from 'node:test';
import { TRIALS_KEY } from '../src/features/trials/data/trial-state.ts';
import assert from 'node:assert/strict';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { FriendMealLibraries, friendMealLibraries } from '../src/features/social/data/FriendMealLibraries.ts';
import { SocialActions } from '../src/features/social/data/SocialActions.ts';
import { reactionsSpec, unseenSpec } from '../src/features/trials/data/friend-reactions.ts';
import { challengesSpec, scoreboardSpec } from '../src/features/trials/data/friend-challenges.ts';
import {
  feedSpec,
  friendProfileSpec,
  friendsSpec,
  leaderboardSpec,
  pendingRequests,
  rankLabel,
  rankValue,
  type Friendship,
} from '../src/features/social/data/models.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const own = id(1),
  friend = id(2);
const incoming = {
  id: id(10),
  requesterId: friend,
  addresseeId: own,
  status: 'pending' as const,
  createdAt: '2026-10-12T00:00:00Z',
  updatedAt: '2026-10-12T00:00:00Z',
  otherUser: {
    id: friend,
    displayName: 'Alex',
    name: null,
    avatar: null,
    friendCode: 'ALEX12',
    equippedTitle: null,
  },
};
const outgoing = {
  ...incoming,
  id: id(11),
  requesterId: own,
  addresseeId: friend,
  otherUser: { ...incoming.otherUser, displayName: null, friendCode: null },
};
function fixture() {
  const values = new Map<string, string>();
  let rows: Friendship[] = [incoming],
    fail = false;
  const calls: unknown[] = [];
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => {
      values.set(k, v);
    },
    remove: async (k: string) => {
      values.delete(k);
    },
    keys: async (prefix: string) => [...values.keys()].filter((k) => k.startsWith(prefix)),
  };
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: own,
    timezone: 'Australia/Brisbane',
    get: async (path) => {
      if (fail) {
        throw Error('Offline');
      }
      if (path === '/api/friends') {
        return { friendships: rows };
      }
      if (path === '/api/friends/feed') {
        return { events: [] };
      }
      if (path === '/api/friends/leaderboard') {
        return { entries: [] };
      }
      return {};
    },
    // #4756: the same answer for a real and a made-up address; only a real one adds a row.
    post: async (_, body) => {
      calls.push(body);
      if ((body as { emailOrCode: string }).emailOrCode !== 'NOBODY1') {
        rows = [outgoing];
      }
      return { message: 'If that account exists, the request was sent or is already there' };
    },
    patch: async (_, body) => {
      calls.push(body);
      const row = { ...incoming, status: 'accepted' as const };
      rows = [];
      return { friendship: row };
    },
    delete: async (_, body) => {
      calls.push(body);
      rows = [];
      fail = true;
      return undefined;
    },
  };
  const resources = new WorkoutResources(storage, connection);
  return { resources, connection, calls, values, service: new SocialActions(resources) };
}
test('incoming requests and sent requests have distinct available actions', () => {
  const grouped = pendingRequests([incoming, outgoing]);
  assert.deepEqual(
    grouped.incoming.map((row) => row.id),
    [incoming.id],
  );
  assert.deepEqual(
    grouped.outgoing.map((row) => row.id),
    [outgoing.id],
  );
});
test('a sent request that names no other account is still sent, and cancels by its own id', async () => {
  // #4803: the server puts the friendship's own id where the other account's id used to be.
  const masked = {
    ...outgoing,
    addresseeId: outgoing.id,
    otherUser: { ...outgoing.otherUser, id: outgoing.id },
  };
  const grouped = pendingRequests([incoming, masked]);
  assert.deepEqual(grouped.outgoing.map((row) => row.id), [masked.id]);
  assert.deepEqual(grouped.incoming.map((row) => row.id), [incoming.id]);
  const f = fixture();
  await f.resources.replace(friendsSpec, { friendships: [masked] });
  await f.service.change('remove', masked.id, masked);
  assert.equal(f.calls.length, 1);
});
test('cannot accept a sent request as the requester', async () => {
  const f = fixture();
  await f.resources.replace(friendsSpec, { friendships: [outgoing] });
  await assert.rejects(
    f.service.change('accept', outgoing.id, outgoing),
    /waiting on your friend/,
  );
  assert.equal(f.calls.length, 0);
});
test('friend request preserves the server masked target', async () => {
  const f = fixture();
  await f.resources.load(friendsSpec);
  await f.service.change('add', '  ALEX12  ');
  assert.deepEqual(f.calls, [{ emailOrCode: 'ALEX12' }]);
  const row = f.resources.state(friendsSpec).data!.friendships[0];
  assert.equal(row.otherUser.displayName, null);
  assert.equal(row.otherUser.friendCode, null);
});
test('a send shows the sent request by re-reading the list, and a made-up address adds none (#4756)', async () => {
  const real = fixture();
  await real.resources.load(friendsSpec);
  const realAnswer = await real.service.change('add', 'ALEX12');
  assert.deepEqual(
    real.resources.state(friendsSpec).data!.friendships.map((row) => row.id),
    [outgoing.id],
  );
  const made = fixture();
  await made.resources.load(friendsSpec);
  const madeAnswer = await made.service.change('add', 'NOBODY1');
  assert.deepEqual(
    made.resources.state(friendsSpec).data!.friendships.map((row) => row.id),
    [incoming.id],
  );
  assert.equal(realAnswer, madeAnswer);
  assert.match(realAnswer ?? '', /If that account exists/);
});
test('successful removal clears profile and foreign feed even when refresh fails', async () => {
  const f = fixture(),
    accepted = { ...incoming, status: 'accepted' as const };
  await f.resources.replace(friendsSpec, { friendships: [accepted] });
  await f.resources.replace(feedSpec, {
    users: { [friend]: { displayName: 'Alex', avatar: 'data:image/jpeg;base64,AAAA', equippedTitle: null } },
    events: [
      {
        type: 'achievement',
        userId: friend,
        displayName: 'Alex',
        avatar: null,
        equippedTitle: null,
        occurredAt: '2026-10-12T00:00:00Z',
        payload: { achievementName: 'Workout completed' },
      },
    ],
  });
  const row = {
    userId: friend,
    displayName: 'Alex',
    avatar: null,
    equippedTitle: null,
    isSelf: false,
    weeklySessions: 2,
    weeklyVolumeKg: 2000,
    weeklyStreak: 3,
    allTimeSessions: 12,
    allTimeVolumeKg: 12000,
    allTimeStreak: 5,
  };
  await f.resources.replace(leaderboardSpec, { entries: [row] });
  const profile = friendProfileSpec(friend);
  await f.resources.replace(profile, {
    id: friend,
    displayName: 'Alex',
    name: null,
    avatar: null,
    friendCode: 'ALEX12',
    equippedTitle: null,
    level: 1,
    levelLabel: 'Starter',
    xp: 0,
    currentLevelXp: 0,
    nextLevelXp: 100,
    lifetimeSessions: 12,
    lifetimeVolumeKg: 12000,
    bestStreak: 5,
    totalDistanceKm: 0,
    trophyCase: [],
    unlockedAchievementIds: [],
    achievements: [],
  });
  await f.service.change('remove', accepted.id, accepted);
  assert.deepEqual(f.resources.state(friendsSpec).data!.friendships, []);
  assert.deepEqual(f.resources.state(feedSpec).data!.events, []);
  assert.deepEqual(f.resources.state(feedSpec).data!.users, {});
  assert.equal(f.resources.state(profile).data, null);
  assert.deepEqual(f.resources.state(leaderboardSpec).data!.entries, []);
  const reopened = new WorkoutResources(
    { get: async (k) => f.values.get(k) ?? null, set: async () => {}, remove: async () => {} },
    f.connection,
  );
  await reopened.load(friendsSpec, false, true);
  assert.deepEqual(reopened.state(friendsSpec).data!.friendships, []);
});
test('feed reads each friend once from users, and a feed cached before users still parses', () => {
  const event = {
    type: 'pr' as const,
    userId: friend,
    displayName: 'Alex',
    avatar: null,
    equippedTitle: null,
    occurredAt: '2026-10-12T00:00:00Z',
    payload: { exerciseName: 'Bench Press', weightKg: 100 },
  };
  const current = feedSpec.schema.parse({
    events: [event, { ...event, occurredAt: '2026-10-11T00:00:00Z' }],
    users: { [friend]: { displayName: 'Alex', avatar: 'data:image/jpeg;base64,AAAA', equippedTitle: null } },
  });
  assert.equal(current.users[friend].avatar, 'data:image/jpeg;base64,AAAA');
  assert.equal(current.events.length, 2);
  const cached = feedSpec.schema.parse({ events: [{ ...event, avatar: 'data:image/jpeg;base64,BBBB' }] });
  assert.deepEqual(cached.users, {});
  assert.equal(cached.events[0].avatar, 'data:image/jpeg;base64,BBBB');
});
test('the This Week streak is the current day streak, and All Time the best one', () => {
  const row = { weeklyStreak: 3, currentStreak: 6, allTimeStreak: 9 } as Parameters<typeof rankValue>[0];
  assert.equal(rankValue(row, 'weekly', 'streak'), 6);
  assert.equal(rankLabel(6, 'weekly', 'streak'), '6 days');
  assert.equal(rankLabel(1, 'weekly', 'streak'), '1 day');
  assert.equal(rankLabel(9, 'alltime', 'streak'), '9 days');
  const older = { weeklyStreak: 3, allTimeStreak: 9 } as Parameters<typeof rankValue>[0];
  assert.equal(rankLabel(rankValue(older, 'weekly', 'streak'), 'weekly', 'streak'), '—');
});

test('removing or declining a friend forgets their meal library (#2218)', async () => {
  for (const kind of ['remove', 'decline'] as const) {
    const f = fixture();
    const row = { ...incoming, status: kind === 'remove' ? ('accepted' as const) : incoming.status };
    await f.resources.replace(friendsSpec, { friendships: [row] });
    const forgotten: string[] = [];
    const real = FriendMealLibraries.prototype.forget;
    FriendMealLibraries.prototype.forget = function (id: string) {
      forgotten.push(id);
      return real.call(this, id);
    };
    try {
      await f.service.change(kind, row.id, row);
    } finally {
      FriendMealLibraries.prototype.forget = real;
    }
    assert.deepEqual(forgotten, [row.id], kind);
    assert.ok(friendMealLibraries(f.resources));
  }
});

test('removing a friend clears their saved reactions and the unseen count (#4680)', async () => {
  const f = fixture(),
    accepted = { ...incoming, status: 'accepted' as const };
  await f.resources.replace(friendsSpec, { friendships: [accepted] });
  const reaction = (n: number, otherUserId: string) => ({
    id: id(n), kind: 'cheer', direction: 'received' as const, eventKind: 'pr' as const, eventId: id(n + 50),
    createdAt: '2026-10-12T00:00:00Z', otherUserId, otherName: 'Someone',
    event: { exerciseName: 'Squat', occurredAt: '2026-10-11T00:00:00Z' },
  });
  const someoneElse = id(3);
  await f.resources.replace(reactionsSpec, { reactions: [reaction(20, friend), reaction(21, someoneElse)], asOf: '2026-10-12T00:00:00Z' } as never);
  await f.resources.replace(unseenSpec('2026-10-01T00:00:00Z'), { count: 2 });
  await f.service.change('remove', accepted.id, accepted).catch(() => undefined);
  assert.equal(f.resources.state(reactionsSpec).data, null);
  assert.ok(![...f.values.keys()].some((k) => k.includes('/api/friends/reactions')));
  assert.equal(f.resources.state(unseenSpec('2026-10-01T00:00:00Z')).data, null);
  assert.ok(![...f.values.keys()].some((k) => k.includes('/api/friends/reactions/unseen')));
});

test('removing a friend drops the saved reactions list even when nothing is loaded in memory (#4687)', async () => {
  const f = fixture(),
    accepted = { ...incoming, status: 'accepted' as const };
  await f.resources.replace(friendsSpec, { friendships: [accepted] });
  await f.resources.replace(reactionsSpec, {
    reactions: [
      {
        id: id(20), kind: 'cheer', direction: 'received', eventKind: 'pr', eventId: id(70),
        createdAt: '2026-10-12T00:00:00Z', otherUserId: friend, otherName: 'Alex',
        event: { exerciseName: 'Squat', occurredAt: '2026-10-11T00:00:00Z' },
      },
    ],
    asOf: '2026-10-12T00:00:00Z',
  } as never);
  assert.ok([...f.values.keys()].some((k) => k.includes('/api/friends/reactions')));
  // A new run: same disk, empty memory. Only the friends list is loaded.
  const storage = {
    get: async (k: string) => f.values.get(k) ?? null,
    set: async (k: string, v: string) => void f.values.set(k, v),
    remove: async (k: string) => void f.values.delete(k),
    keys: async (prefix: string) => [...f.values.keys()].filter((k) => k.startsWith(prefix)),
  };
  const fresh = new WorkoutResources(storage, f.connection);
  assert.equal(fresh.state(reactionsSpec).data, null);
  await new SocialActions(fresh).change('remove', accepted.id, accepted).catch(() => undefined);
  assert.ok(![...f.values.keys()].some((k) => k.includes('/api/friends/reactions')));
});

test('removing a friend drops the saved challenge list and every saved scoreboard from the disk copy (#4694)', async () => {
  const f = fixture(),
    accepted = { ...incoming, status: 'accepted' as const };
  // A copy of the list is kept only while the Trial is on (#5083).
  f.values.set(TRIALS_KEY, JSON.stringify({ 'challenges': { on: true, lastOpened: null, verdict: null, note: '' } }));
  await f.resources.replace(friendsSpec, { friendships: [accepted] });
  const challenge = {
    id: id(60), metric: 'sessions' as const, mode: 'compete' as const, target: null, startsOn: '2026-12-09', endsOn: '2026-12-15', myState: 'accepted' as const,
    finished: false, creatorId: own, creatorName: 'Me', isCreator: true, memberCount: 2,
  };
  await f.resources.replace(challengesSpec, { challenges: [challenge], asOf: '2026-12-12T00:00:00Z' });
  await f.resources.replace(scoreboardSpec(id(60)), {
    challenge, asOf: '2026-12-12T00:00:00Z',
    rows: [{ userId: friend, name: 'Alex', isMe: false, state: 'accepted', score: 2, rank: 1 }],
  });
  assert.ok([...f.values.keys()].some((k) => k.includes('/api/friends/challenges')), 'saved before');
  // A new run: same disk, empty memory. Only the friends list is loaded.
  const storage = {
    get: async (k: string) => f.values.get(k) ?? null,
    set: async (k: string, v: string) => void f.values.set(k, v),
    remove: async (k: string) => void f.values.delete(k),
    keys: async (prefix: string) => [...f.values.keys()].filter((k) => k.startsWith(prefix)),
  };
  const fresh = new WorkoutResources(storage, f.connection);
  assert.equal(fresh.state(challengesSpec).data, null);
  await new SocialActions(fresh).change('remove', accepted.id, accepted).catch(() => undefined);
  assert.ok(![...f.values.keys()].some((k) => k.includes('/api/friends/challenges')), 'the saved copies are gone');
});
