// #4877: a small stand-in for the routes as they were merged in #5336. Made-up people and programs.
import { ApiError } from '../../src/features/account/api/client.ts';
import type { AccountConnection } from '../../src/features/account/session.ts';
import { WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

export const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ME = id(1);
export const SAM = id(2);
export const ALEX = id(3);
const person = (userId: string, name: string) => ({ id: userId, displayName: name, name: null, avatar: null });
const names: Record<string, string> = { [ME]: 'Me Test', [SAM]: 'Sam', [ALEX]: 'Alex' };

export const friendship = (other: string, n: number) => ({
  id: id(100 + n),
  requesterId: other,
  addresseeId: ME,
  status: 'accepted',
  createdAt: 'x',
  updatedAt: 'x',
  otherUser: { ...person(other, names[other]!), friendCode: null, equippedTitle: null },
});

export const link = (senderId: string, receiverId: string, status: 'pending' | 'accepted', n: number) => ({
  id: id(200 + n),
  kind: 'programs' as const,
  senderId,
  receiverId,
  status,
  createdAt: '2026-12-20T02:00:00.000Z',
  updatedAt: '2026-12-20T02:00:00.000Z',
  otherUser: person(senderId === ME ? receiverId : senderId, names[senderId === ME ? receiverId : senderId]!),
});

export const program = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: id(300 + n),
  userId: ME,
  name,
  isActive: false,
  sessions: [{ id: id(400 + n), programId: id(300 + n), name: 'Day A', position: 0, exercises: [{ id: id(500 + n), sessionId: id(400 + n), exerciseName: 'Squat', position: 0 }] }],
  ...over,
});

export const received = (programId: string, name: string, sender: string | null, assignedAt = '2026-12-24T02:00:00.000Z') => ({
  assignmentId: `a-${programId}`,
  programId,
  name,
  isActive: false,
  assignedAt,
  sender: sender ? person(sender, names[sender]!) : { id: null, displayName: null, name: null, avatar: null },
});

export const server = {
  /** A server from before #5336: the query is ignored and neither new key is answered. */
  old: false,
  friends: [] as ReturnType<typeof friendship>[],
  links: [] as ReturnType<typeof link>[],
  trainers: [] as object[],
  programs: [] as object[],
  fromTrainers: [] as object[],
  fromFriends: [] as ReturnType<typeof received>[],
  /** Asking is silently dropped, as during the cool-off. */
  cooling: false,
  /** The next send is applied and its answer is lost. */
  lose: false,
  refuse: null as ApiError | null,
  /** Reads never answer, but for a friend's profile, which is never saved. */
  silent: false,
  /** This one read fails. */
  down: null as string | null,
  calls: [] as string[],
  sent: [] as { friendId: string; body: any }[],
  reads: [] as string[],
};
export const reset = () =>
  Object.assign(server, {
    old: false, friends: [friendship(SAM, 1), friendship(ALEX, 2)], links: [], trainers: [], programs: [], fromTrainers: [],
    fromFriends: [], cooling: false, lose: false, refuse: null, silent: false, down: null, calls: [], sent: [], reads: [],
  });

export function connect(userId = ME, disk = new Map<string, string>()) {
  const storage = {
    get: async (k: string) => disk.get(k) ?? null,
    set: async (k: string, v: string) => void disk.set(k, v),
    remove: async (k: string) => void disk.delete(k),
    keys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
  };
  const mine = () => userId === ME;
  const get = async (path: string, query?: Record<string, string>) => {
    server.reads.push(path);
    if (path === server.down) throw new ApiError(500);
    if (server.silent && !path.startsWith('/api/profile/')) return new Promise(() => {});
    const include = query?.include === 'programs' && !server.old;
    if (path === '/api/friends') return { friendships: mine() ? server.friends : [] };
    if (path === '/api/friends/challenges') return { challenges: [], asOf: 'x' };
    if (path === '/api/friends/feed') return { users: {}, events: [] };
    if (path === '/api/friends/leaderboard') return { entries: [] };
    if (path === '/api/workout-templates') return { programs: mine() ? server.programs : [] };
    if (path === '/api/trainer/relationships') {
      const links = mine() ? server.links : [];
      return {
        asTrainer: mine() ? server.trainers : [],
        asTrainee: [],
        ...(include ? { programLinks: { sending: links.filter((l) => l.senderId === userId), receiving: links.filter((l) => l.receiverId === userId) } } : {}),
      };
    }
    if (path === '/api/trainer/assigned-to-me') {
      return { assignments: mine() ? server.fromTrainers : [], ...(include ? { fromFriends: mine() ? server.fromFriends : [] } : {}) };
    }
    if (path.startsWith('/api/profile/')) {
      const friend = path.split('/').at(-1)!;
      return {
        id: friend, displayName: names[friend], name: null, avatar: null, friendCode: null, equippedTitle: null, level: 2, levelLabel: 'L', xp: 1,
        currentLevelXp: 0, nextLevelXp: 2, lifetimeSessions: 1, lifetimeVolumeKg: 1, bestStreak: 1, totalDistanceKm: 0, trophyCase: [],
        unlockedAchievementIds: [], achievements: [],
      };
    }
    throw new ApiError(500);
  };
  const write = async (verb: string, path: string, body: any, query?: Record<string, string>) => {
    server.calls.push(`${verb} ${path}${query?.include ? `?include=${query.include}` : ''}${body?.action ? ` ${body.action}` : ''}`);
    if (server.refuse) throw server.refuse;
    if (path === '/api/trainer/program-links') {
      if (!server.cooling) server.links = [...server.links, link(ME, body.friendId, 'pending', 9)];
      return { message: 'If they can be asked now, the request was sent or is already there' };
    }
    if (path.startsWith('/api/trainer/relationships/')) {
      const found = server.links.find((l) => l.id === path.split('/').at(-1));
      // Without the query the route does not know these ids.
      if (!found || query?.include !== 'programs') throw new ApiError(404);
      server.links = server.links.filter((l) => l !== found);
      const changed = { ...found, status: body.action === 'accept' ? ('accepted' as const) : ('revoked' as const) };
      if (changed.status === 'accepted') server.links = [...server.links, changed as ReturnType<typeof link>];
      return { programLink: changed };
    }
    if (/^\/api\/trainer\/trainees\/.+\/programs$/.test(path)) {
      server.sent.push({ friendId: path.split('/')[4]!, body });
      if (server.lose) {
        server.lose = false;
        throw new TypeError('Network request failed');
      }
      return { ok: true, assignmentId: id(900) };
    }
    if (path.startsWith('/api/friends/')) {
      const found = server.friends.find((row) => row.id === path.split('/').at(-1));
      server.friends = server.friends.filter((row) => row !== found);
      server.links = server.links.filter((l) => l.senderId !== found?.otherUser.id && l.receiverId !== found?.otherUser.id);
      server.fromFriends = server.fromFriends.map((row) => (row.sender.id === found?.otherUser.id ? received(row.programId, row.name, null) : row));
      return {};
    }
    // The program store's own uploads are not under test.
    throw new TypeError('Network request failed');
  };
  const connection = {
    origin: 'https://example.com',
    userId,
    timezone: 'UTC',
    get,
    post: (path: string, body: unknown, query?: Record<string, string>) => write('POST', path, body, query),
    put: (path: string, body: unknown) => write('PUT', path, body),
    patch: (path: string, body: unknown, query?: Record<string, string>) => write('PATCH', path, body, query),
    delete: (path: string, body: unknown, query?: Record<string, string>) => write('DELETE', path, body, query),
  } as unknown as AccountConnection;
  return new WorkoutResources(storage, connection);
}
