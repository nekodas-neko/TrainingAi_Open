/**
 * PS-39 — the social graph: `friends`, `friends/[id]`, `friends/feed` and `profile/[userId]`.
 *
 * Batched because they are the one place in this app where **one user's data can reach another**,
 * and they verify as a set: a friendship is created by the first, accepted by the second, and is
 * the only thing that unlocks the other two. Everything else in the app is single-user, so an
 * ownership slip elsewhere shows the caller their own data; a slip here shows them someone else's.
 *
 * The invariants that carry that weight:
 *
 *   · **`profile/[userId]` refuses a non-friend BEFORE it reads anything.** The friendship check is
 *     the entire boundary — there is no row-level filter behind it, the queries take the requested
 *     `userId` verbatim. It must 403 without touching the database.
 *   · **The response is an explicit field list, not the user row.** `db.select()` fetches the whole
 *     `users` row — email and every auth column with it — and only the named fields are returned.
 *   · **`friends/feed` scopes to the caller's own friend ids**, and short-circuits to an empty feed
 *     without querying at all when there are none.
 *   · **A friend request is rate-limited because a request is a way to probe for accounts** —
 *     the route's comment says so, which makes the limit a security control rather than a
 *     courtesy.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NotFoundError, UserFacingError } from '@trainingai/shared/errors'

type Row = Record<string, unknown>

const listFriendships = vi.fn(async (_u: string) => [] as Row[])
const sendFriendRequest = vi.fn(async (_u: string, _t: string) => ({ id: 'fr-1', status: 'pending' }) as Row)
const acceptFriendRequest = vi.fn(async (_id: string, _u: string) => ({ id: 'fr-1', status: 'accepted' }) as Row)
const declineFriendRequest = vi.fn(async (_id: string, _u: string) => undefined)
const removeFriend = vi.fn(async (_id: string, _u: string) => undefined)
const getFriendIds = vi.fn(async (_u: string) => [] as string[])
const reportServerError = vi.fn()
const computeAchievements = vi.fn(async (_u: string, _tz: string) => achievements() as Row)

/** A chainable drizzle stub. Each `db.select(...)` consumes the next queued result, so a route
 *  making three queries in a Promise.all gets them in the order it wrote them. */
let dbResults: unknown[] = []
const dbSelect = vi.fn()
const dbExecute = vi.fn(async () => ({ rows: [{ total: 0 }] }))
const makeChain = () => {
  const result = dbResults.shift() ?? []
  const chain: Record<string, unknown> = {}
  for (const m of ['from', 'where', 'orderBy', 'limit', 'groupBy', 'innerJoin', 'leftJoin']) {
    chain[m] = () => chain
  }
  // Awaiting the builder is what runs it — drizzle's builders are thenables.
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return chain
}

let sessionUser: { id: string; timezone?: string } | null = { id: 'u-me', timezone: 'Australia/Brisbane' }
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/data', () => {
  // Built inside the returned function: `vi.mock` is hoisted above the consts above.
  const repo = async () => ({
    listFriendships, sendFriendRequest, acceptFriendRequest, declineFriendRequest,
    removeFriend, getFriendIds,
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})
vi.mock('@/lib/data/postgres/client', () => ({
  getDb: () => ({ select: (...a: unknown[]) => dbSelect(...a), execute: () => dbExecute() }),
}))
vi.mock('@/lib/achievements', () => ({
  computeAchievements: (u: string, tz: string) => computeAchievements(u, tz),
}))
let rateAllowed = true
const rateLimitCalls: string[] = []
// The real limiter, recorded, with a switch to refuse: the friend-request test below counts
// through the real window.
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>()
  return {
    ...actual,
    rateLimit: (key: string, limit: number, windowMs: number) => {
      rateLimitCalls.push(key)
      return rateAllowed && actual.rateLimit(key, limit, windowMs)
    },
  }
})
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

import { GET as listFriends, POST as requestFriend } from '@/app/api/friends/route'
import { PATCH as respondToRequest, DELETE as unfriend } from '@/app/api/friends/[id]/route'
import { GET as friendsFeed } from '@/app/api/friends/feed/route'
import { GET as friendProfile } from '@/app/api/profile/[userId]/route'

const ME = '00000000-0000-4000-8000-00000000000a'
const FRIEND = '00000000-0000-4000-8000-00000000000b'
const STRANGER = '00000000-0000-4000-8000-00000000000c'
const OTHER_FRIEND = '00000000-0000-4000-8000-00000000000d'
const QUIET_FRIEND = '00000000-0000-4000-8000-00000000000e'
const REQUEST_ID = '00000000-0000-4000-8000-0000000000f1'

const achievements = (over: Row = {}) => ({
  level: 7, levelLabel: 'Strong', xp: 1200, currentLevelXp: 200, nextLevelXp: 500,
  lifetimeStats: { sessions: 42, totalVolumeKg: 90000, bestStreak: 9 },
  achievements: [
    { id: 'first-lift', unlocked: true, xpReward: 10 },
    { id: 'century', unlocked: true, xpReward: 100 },
    { id: 'iron-will', unlocked: true, xpReward: 50 },
    { id: 'marathon', unlocked: false, xpReward: 500 },
  ],
  ...over,
})

/** The whole `users` row the profile route selects — including what must never be returned. */
const userRow = (over: Row = {}) => ({
  id: FRIEND, displayName: 'Sam', name: 'Sam Smith', avatar: 'a.png',
  friendCode: 'ABC123', equippedTitle: 'Lifter',
  email: 'sam@private.example', passwordHash: '$2b$never', timezone: 'Europe/Berlin',
  dateOfBirth: '1990-01-01', ...over,
})

const post = (body: unknown) =>
  requestFriend(new Request('http://localhost/api/friends', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as never)
const patch = (body: unknown, id = REQUEST_ID) =>
  respondToRequest(new Request(`http://localhost/api/friends/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) as never, { params: Promise.resolve({ id }) } as never)
const del = (id = REQUEST_ID) =>
  unfriend(new Request(`http://localhost/api/friends/${id}`, { method: 'DELETE' }) as never,
    { params: Promise.resolve({ id }) } as never)
const profile = (userId: string) =>
  friendProfile(new Request(`http://localhost/api/profile/${userId}`) as never,
    { params: Promise.resolve({ userId }) } as never)

let seq = 0
const freshUser = () => { sessionUser = { id: `${ME}-${++seq}`, timezone: 'Australia/Brisbane' } }

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: ME, timezone: 'Australia/Brisbane' }
  rateAllowed = true
  rateLimitCalls.length = 0
  listFriendships.mockResolvedValue([])
  sendFriendRequest.mockResolvedValue({ id: 'fr-1', status: 'pending' })
  acceptFriendRequest.mockResolvedValue({ id: 'fr-1', status: 'accepted' })
  getFriendIds.mockResolvedValue([])
  computeAchievements.mockResolvedValue(achievements())
  dbResults = []
  dbSelect.mockImplementation(() => makeChain())
  dbExecute.mockResolvedValue({ rows: [{ total: 0 }] })
})

describe('GET/POST /api/friends', () => {
  it('refuses both verbs without a session', async () => {
    sessionUser = null
    expect((await listFriends()).status).toBe(401)
    expect((await post({ emailOrCode: 'a@b.c' })).status).toBe(401)
  })

  it('lists only the caller\'s own friendships, uncacheable', async () => {
    listFriendships.mockResolvedValue([{ id: 'f1', status: 'accepted' }])
    const res = await listFriends()
    expect(listFriendships).toHaveBeenCalledWith(ME)
    expect((await res.json()).friendships).toHaveLength(1)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('requires an emailOrCode string and trims it', async () => {
    expect((await post({})).status).toBe(400)
    expect((await post({ emailOrCode: 42 })).status).toBe(400)
    expect((await post({ emailOrCode: '' })).status).toBe(400)
    expect(sendFriendRequest).not.toHaveBeenCalled()

    expect((await post({ emailOrCode: '  sam@example.com  ' })).status).toBe(202)
    expect(sendFriendRequest).toHaveBeenCalledWith(ME, 'sam@example.com')
  })

  it('refuses an oversized body', async () => {
    expect((await post({ emailOrCode: 'x'.repeat(8 * 1024) })).status).toBe(413)
    expect(sendFriendRequest).not.toHaveBeenCalled()
  })

  // The answer no longer separates real accounts from made-up ones (#4756), so the limit is a second
  // layer rather than the only control; its number is still load-bearing, so its number is load-bearing rather than a courtesy.
  it('rate-limits the eleventh request in the window, as a second layer behind the one answer', async () => {
    freshUser()  // its own budget: the cases above already spent some of the default user's
    for (let i = 0; i < 10; i++) expect((await post({ emailOrCode: `p${i}@x.co` })).status).toBe(202)
    const res = await post({ emailOrCode: 'p10@x.co' })
    expect(res.status).toBe(429)
    expect(sendFriendRequest).toHaveBeenCalledTimes(10)
  })

  // #4744: the body is Zod-checked, 3 to 254 characters after trimming.
  it('refuses a body that is too short, too long, not a string or padded to nothing', async () => {
    freshUser()
    for (const emailOrCode of ['ab', '   ab   ', ' '.repeat(10), 'x'.repeat(255), ['a@b.co'], { a: 1 }, null]) {
      const res = await post({ emailOrCode })
      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
    expect((await post([])).status).toBe(400)
    expect((await post({ emailOrCode: 'abc', role: 'admin' })).status).toBe(400)
    expect(sendFriendRequest).not.toHaveBeenCalled()
    freshUser()
    expect((await post({ emailOrCode: 'abc' })).status).toBe(202)
    expect((await post({ emailOrCode: `${'x'.repeat(242)}@example.com` })).status).toBe(202)
  })

  // #4744, #4756: a real account, no account, already requested and already friends are one answer,
  // and so is the accepting of a request they had already sent you.
  it('answers the same status and body whether the account exists or not', async () => {
    freshUser()
    const outcomes: Array<() => void> = [
      () => sendFriendRequest.mockResolvedValueOnce({ id: 'fr-1', status: 'pending' }),
      () => sendFriendRequest.mockResolvedValueOnce({ id: 'fr-1', status: 'accepted' }),
      () => sendFriendRequest.mockRejectedValueOnce(new NotFoundError('User')),
      () => sendFriendRequest.mockRejectedValueOnce(new UserFacingError('Friend request already exists', 409)),
      () => sendFriendRequest.mockRejectedValueOnce(new UserFacingError('You are already friends', 409)),
    ]
    const answers: unknown[] = []
    for (const arrange of outcomes) {
      arrange()
      const res = await post({ emailOrCode: 'sam@example.com' })
      expect(res.status).toBe(202)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      answers.push(await res.json())
    }
    expect(answers).toEqual(Array(outcomes.length).fill({ message: 'If that account exists, the request was sent or is already there' }))
    expect(JSON.stringify(answers)).not.toContain('friendship')
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('still echoes another refusal, such as adding yourself, without recording a fault', async () => {
    freshUser()
    sendFriendRequest.mockRejectedValue(new UserFacingError('Cannot add yourself'))
    const res = await post({ emailOrCode: 'sam@example.com' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Cannot add yourself' })
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('hides an unexpected failure behind a generic message, and records it', async () => {
    freshUser()
    sendFriendRequest.mockRejectedValue(new Error('column "friend_code" does not exist'))
    const res = await post({ emailOrCode: 'sam@example.com' })
    expect(res.status).toBe(500)
    // The driver's text names a column and would otherwise reach the client.
    expect(await res.json()).toEqual({ error: 'Could not send that request' })
    expect(reportServerError).toHaveBeenCalledTimes(1)
  })
})

describe('PATCH/DELETE /api/friends/[id]', () => {
  it('refuses without a session and on a malformed id', async () => {
    sessionUser = null
    expect((await patch({ action: 'accept' })).status).toBe(401)
    expect((await del()).status).toBe(401)

    sessionUser = { id: ME }
    expect((await patch({ action: 'accept' }, 'not-a-uuid')).status).toBe(400)
    expect((await del('not-a-uuid')).status).toBe(400)
    expect(acceptFriendRequest).not.toHaveBeenCalled()
    expect(removeFriend).not.toHaveBeenCalled()
  })

  // The caller's id comes from the SESSION, never the body — it is what stops one user accepting
  // or deleting a friendship that is not theirs.
  it('acts on the request as the session user, not as anyone the body names', async () => {
    // #4942: the body is a strict schema, so a stray user id is refused outright, not ignored.
    expect((await patch({ action: 'accept', userId: STRANGER })).status).toBe(400)
    expect(acceptFriendRequest).not.toHaveBeenCalled()
    await patch({ action: 'accept' })
    expect(acceptFriendRequest).toHaveBeenCalledWith(REQUEST_ID, ME)

    await patch({ action: 'decline' })
    expect(declineFriendRequest).toHaveBeenCalledWith(REQUEST_ID, ME)

    await del()
    expect(removeFriend).toHaveBeenCalledWith(REQUEST_ID, ME)
  })

  it('answers 204 with no body for decline and remove', async () => {
    const declined = await patch({ action: 'decline' })
    expect(declined.status).toBe(204)
    expect(await declined.text()).toBe('')
    expect((await del()).status).toBe(204)
  })

  it('rejects an unknown action without touching the repository', async () => {
    for (const action of ['block', '', undefined, 7]) {
      const res = await patch({ action })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid action' })
    }
    expect(acceptFriendRequest).not.toHaveBeenCalled()
    expect(declineFriendRequest).not.toHaveBeenCalled()
  })

  it('turns a repository refusal into its own status, not a 500', async () => {
    acceptFriendRequest.mockRejectedValue(new NotFoundError('Friend request'))
    const res = await patch({ action: 'accept' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Friend request not found' })
    expect(reportServerError).not.toHaveBeenCalled()
  })
})

describe('GET /api/friends/feed', () => {
  it('refuses without a session', async () => {
    sessionUser = null
    expect((await friendsFeed()).status).toBe(401)
  })

  it('answers an empty feed without querying at all when there are no friends', async () => {
    const res = await friendsFeed()
    expect(await res.json()).toEqual({ events: [], users: {} })
    expect(dbSelect).not.toHaveBeenCalled()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('builds the feed from the caller\'s own friend ids', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    const now = new Date('2026-09-08T10:00:00Z')
    const earlier = new Date('2026-09-07T10:00:00Z')
    dbResults = [
      [{ userId: FRIEND, exerciseName: 'Squat', estimated1rm: 140, achievedAt: earlier }],
      [{ userId: FRIEND, startedAt: now, completedAt: now }],
      [{ id: FRIEND, displayName: 'Sam', name: 'Sam Smith', avatar: 'a.png', equippedTitle: 'Lifter' }],
    ]
    const body = await (await friendsFeed()).json()
    expect(getFriendIds).toHaveBeenCalledWith(ME)
    // Newest first: the completed session outranks the earlier PR.
    expect(body.events.map((e: Row) => e.type)).toEqual(['achievement', 'pr'])
    expect(body.events[1]).toMatchObject({
      userId: FRIEND, displayName: 'Sam', payload: { exerciseName: 'Squat', weightKg: 140 },
    })
  })

  // #3796: an avatar is a data URI of up to its cap, so it is sent once per friend in `users`
  // rather than on every event.
  it('sends each friend once in users, and no avatar on the events', async () => {
    getFriendIds.mockResolvedValue([FRIEND, OTHER_FRIEND])
    const at = (h: number) => new Date(Date.UTC(2026, 8, 8, h))
    dbResults = [
      [1, 2, 3].map(h => ({ userId: FRIEND, exerciseName: 'Squat', estimated1rm: 140, achievedAt: at(h) })),
      [{ userId: OTHER_FRIEND, startedAt: at(4), completedAt: at(5) }],
      [
        { id: FRIEND, displayName: 'Sam', name: null, avatar: 'data:image/jpeg;base64,SAM', equippedTitle: 'Lifter' },
        { id: OTHER_FRIEND, displayName: 'Kai', name: null, avatar: null, equippedTitle: null },
        { id: QUIET_FRIEND, displayName: 'Lee', name: null, avatar: 'data:image/jpeg;base64,LEE', equippedTitle: null },
      ],
    ]
    const body = await (await friendsFeed()).json()
    expect(body.events).toHaveLength(4)
    expect(body.events.every((e: Row) => e.avatar === null)).toBe(true)
    expect(body.users).toEqual({
      [FRIEND]: { displayName: 'Sam', avatar: 'data:image/jpeg;base64,SAM', equippedTitle: 'Lifter' },
      [OTHER_FRIEND]: { displayName: 'Kai', avatar: null, equippedTitle: null },
    })
    // A friend with no event in the feed is not sent at all.
    expect(JSON.stringify(body)).not.toContain('LEE')
    expect(JSON.stringify(body).split('base64,SAM')).toHaveLength(2)
  })

  it('is rate limited per user', async () => {
    rateAllowed = false
    const res = await friendsFeed()
    expect(res.status).toBe(429)
    expect(getFriendIds).not.toHaveBeenCalled()
    expect(rateLimitCalls).toContain(`friends-feed:${ME}`)
  })

  it('drops an event whose author is not in the friend set', async () => {
    // The rows and the user lookup are separate queries; a row for someone the second did not
    // return must not become an event attributed to "Unknown".
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [
      [{ userId: STRANGER, exerciseName: 'Deadlift', estimated1rm: 200, achievedAt: new Date() }],
      [],
      [{ id: FRIEND, displayName: 'Sam', name: 'Sam Smith', avatar: null, equippedTitle: null }],
    ]
    expect((await (await friendsFeed()).json()).events).toEqual([])
  })

  it('omits a session that was started but never completed', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [
      [],
      [{ userId: FRIEND, startedAt: new Date(), completedAt: null }],
      [{ id: FRIEND, displayName: 'Sam', name: null, avatar: null, equippedTitle: null }],
    ]
    expect((await (await friendsFeed()).json()).events).toEqual([])
  })
})

describe('GET /api/profile/[userId]', () => {
  it('refuses without a session and on a malformed id', async () => {
    sessionUser = null
    expect((await profile(FRIEND)).status).toBe(401)

    sessionUser = { id: ME }
    expect((await profile('not-a-uuid')).status).toBe(400)
    expect(getFriendIds).not.toHaveBeenCalled()
  })

  // The entire boundary. There is no row-level filter behind this check — the queries below take
  // the requested userId verbatim — so it must refuse before any of them run.
  it('403s a stranger before reading anything', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    const res = await profile(STRANGER)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Not a friend' })
    expect(dbSelect).not.toHaveBeenCalled()
    expect(dbExecute).not.toHaveBeenCalled()
    expect(computeAchievements).not.toHaveBeenCalled()
  })

  it('lets a friend through, and lets the caller read their own profile without a friendship', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow()]]
    expect((await profile(FRIEND)).status).toBe(200)

    // Self: the friend lookup is skipped entirely.
    getFriendIds.mockClear()
    dbResults = [[userRow({ id: ME })]]
    expect((await profile(ME)).status).toBe(200)
    expect(getFriendIds).not.toHaveBeenCalled()
  })

  // `db.select()` fetches the whole users row. Only the named fields may come back.
  it('returns a field list, never the user row it read', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow()]]
    const body = await (await profile(FRIEND)).json()
    expect(body.displayName).toBe('Sam')
    expect(body.friendCode).toBe('ABC123')
    expect(body).not.toHaveProperty('email')
    expect(body).not.toHaveProperty('passwordHash')
    expect(body).not.toHaveProperty('timezone')
    expect(body).not.toHaveProperty('dateOfBirth')
    expect(JSON.stringify(body)).not.toContain('sam@private.example')
  })

  it('404s a friend id with no user row behind it', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[]]
    expect((await profile(FRIEND)).status).toBe(404)
  })

  it('shows the three highest-value unlocked achievements as the trophy case', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow()]]
    const body = await (await profile(FRIEND)).json()
    // century 100 > iron-will 50 > first-lift 10; marathon is locked and cannot appear.
    expect(body.trophyCase).toEqual(['century', 'iron-will', 'first-lift'])
    expect(body.unlockedAchievementIds).not.toContain('marathon')
  })

  it('shows the pins the friend saved, in pin order, instead of the top three', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow({ trophyPins: ['first-lift', 'century'] })]]
    const body = await (await profile(FRIEND)).json()
    expect(body.trophyCase).toEqual(['first-lift', 'century'])
  })

  it('does not show a pin that is locked, and falls back to the top three if none is usable', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow({ trophyPins: ['marathon', 'iron-will'] })]]
    expect((await (await profile(FRIEND)).json()).trophyCase).toEqual(['iron-will'])
    dbResults = [[userRow({ trophyPins: ['marathon'] })]]
    expect((await (await profile(FRIEND)).json()).trophyCase).toEqual(['century', 'iron-will', 'first-lift'])
  })

  it('computes a friend\'s achievements in the FRIEND\'s timezone', async () => {
    // #5011: the badges count in their owner's days. With the viewer's, changing your own timezone and
    // watching which badges move would narrow down what time of day a friend trains.
    sessionUser = { id: ME, timezone: 'America/New_York' }
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow({ timezone: 'Europe/Berlin' })]]
    await profile(FRIEND)
    expect(computeAchievements).toHaveBeenCalledWith(FRIEND, 'Europe/Berlin')
  })

  it('answers no-store, because a friend\'s stats are not shared-cacheable', async () => {
    getFriendIds.mockResolvedValue([FRIEND])
    dbResults = [[userRow()]]
    expect((await profile(FRIEND)).headers.get('Cache-Control')).toBe('private, no-store')
  })
})
