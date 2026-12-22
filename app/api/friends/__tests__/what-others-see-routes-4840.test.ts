// #4840: the profile and leaderboard answers, called for real, carry exactly the fields "Who sees what" lists.
// The type check (`satisfies PublicProfile`, `: LeaderboardEntry`) stops a field being added without the description
// knowing; this is the runtime half, with the answers' own shapes, so a route that sends one more key fails here.
import { describe, expect, it, vi } from 'vitest'
import { LEADERBOARD_FIELDS, PROFILE_FIELDS } from '@trainingai/shared/sharing/what-others-see'

const ME = '00000000-0000-4000-8000-0000000000a1'
const FRIEND = '00000000-0000-4000-8000-0000000000b2'

// A drizzle-style chain that answers each query, in the order the route starts them, with the next prepared rows.
let queue: unknown[][] = []
const chain = (): unknown => {
  const rows = queue.shift() ?? []
  const node: Record<string, unknown> = {}
  const proxy: unknown = new Proxy(node, {
    get: (_t, prop) => (prop === 'then' ? (ok: (v: unknown) => unknown) => Promise.resolve(rows).then(ok) : () => proxy),
  })
  return proxy
}
const db = { select: chain, selectDistinct: chain, execute: async () => ({ rows: [{ total: 12.5 }] }) }

const repo = { getFriendIds: async () => [FRIEND] }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: ME, timezone: 'Australia/Sydney' } }) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => repo }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => db }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => undefined }))
vi.mock('@/lib/achievements', () => ({
  computeAchievements: async () => ({
    level: 3,
    levelLabel: 'Lifter',
    xp: 300,
    currentLevelXp: 100,
    nextLevelXp: 400,
    lifetimeStats: { sessions: 9, totalVolumeKg: 4000, bestStreak: 4, totalSets: 90, totalDistanceKm: 0 },
    achievements: [
      { id: 'steps_5k', name: 'Walker', description: 'x', icon: 'i', category: 'Steps', xpReward: 25, unlocked: true, progress: 1, goal: 5000, current: 6000 },
    ],
    degraded: ['sleep'],
  }),
}))

const sorted = (keys: Iterable<string>) => [...keys].sort()

describe('the profile and leaderboard answers, against the shared description (#4840)', () => {
  it('a friend’s profile carries exactly the fields the description lists, degraded note included', async () => {
    queue = [[{ id: FRIEND, displayName: 'Friend', name: null, avatar: null, friendCode: 'ABC123', equippedTitle: null, trophyPins: null, secretField: 'x', email: 'a@example.test' }]]
    const { GET } = await import('../../profile/[userId]/route')
    const res = await GET(new Request('http://localhost/api/profile/x'), { params: Promise.resolve({ userId: FRIEND }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(sorted(Object.keys(body))).toEqual(sorted(Object.keys(PROFILE_FIELDS)))
  })

  it('the leaderboard entry carries exactly the fields the description lists', async () => {
    const user = { id: ME, displayName: 'Me', name: null, avatar: null, equippedTitle: null, timezone: 'Australia/Sydney' }
    queue = [[user], [], [], [], [], [], []]
    const { GET } = await import('../leaderboard/route')
    const res = await GET(new Request('http://localhost/api/friends/leaderboard'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { entries: Record<string, unknown>[] }
    expect(body.entries).toHaveLength(1)
    expect(sorted(Object.keys(body.entries[0]))).toEqual(sorted(Object.keys(LEADERBOARD_FIELDS)))
  })
})
