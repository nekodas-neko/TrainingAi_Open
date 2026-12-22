// #4843 on the route: a friend gets badges but no health figures; your own profile keeps them. Made-up figures.
import { describe, expect, it, vi } from 'vitest'

const ME = '00000000-0000-4000-8000-000000484301'
const FRIEND = '00000000-0000-4000-8000-000000484302'

const chain = (): unknown => {
  const rows = [{ id: FRIEND, displayName: 'Made Up', trophyPins: null }]
  const proxy: unknown = new Proxy({}, {
    get: (_t, prop) => (prop === 'then' ? (ok: (v: unknown) => unknown) => Promise.resolve(rows).then(ok) : () => proxy),
  })
  return proxy
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: ME, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ getFriendIds: async () => [FRIEND] }) }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({ select: chain, execute: async () => ({ rows: [{ total: 0 }] }) }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const achievement = (id: string, unlocked: boolean, goal: number, current: number) =>
  ({ id, name: id, description: 'x', icon: 'i', category: 'x', xpReward: 1, unlocked, progress: Math.min(1, current / goal), goal, current })
const real = [achievement('steps_10k', true, 10000, 12345), achievement('weight_30', false, 30, 12), achievement('sets_1000', false, 1000, 640)]
vi.mock('@/lib/achievements', () => ({
  computeAchievements: async () => ({
    level: 1, levelLabel: 'x', xp: 1, currentLevelXp: 0, nextLevelXp: 2,
    lifetimeStats: { sessions: 1, totalVolumeKg: 1, bestStreak: 1, totalSets: 1, totalDistanceKm: 0 },
    achievements: real,
  }),
}))

async function achievementsOf(userId: string) {
  const { GET } = await import('../[userId]/route')
  const res = await GET(new Request(`http://localhost/api/profile/${userId}`), { params: Promise.resolve({ userId }) })
  expect(res.status).toBe(200)
  return ((await res.json()) as { achievements: { id: string; current: number; progress: number }[] }).achievements
    .map(({ id, current, progress }) => ({ id, current, progress }))
}

describe('GET /api/profile/[userId] health figures (#4843)', () => {
  it('sends a friend no health figure beyond the badge, and training figures as they are', async () => {
    expect(await achievementsOf(FRIEND)).toEqual([
      { id: 'steps_10k', current: 10000, progress: 1 },
      { id: 'weight_30', current: 0, progress: 0 },
      { id: 'sets_1000', current: 640, progress: 0.64 },
    ])
  })

  it('sends you your own figures', async () => {
    expect(await achievementsOf(ME)).toEqual(real.map(({ id, current, progress }) => ({ id, current, progress })))
  })
})
