// #5011: a friend's badges are counted in the friend's timezone, so the viewer changing theirs moves nothing.
import { describe, expect, it, vi } from 'vitest'

const ME = '00000000-0000-4000-8000-000000501101'
const FRIEND = '00000000-0000-4000-8000-000000501102'

const calls: Array<[string, string]> = []
let asked = ''
const chain = (): unknown => {
  const proxy: unknown = new Proxy({}, {
    get: (_t, prop) => (prop === 'then'
      ? (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) =>
          Promise.resolve([{ id: asked, displayName: 'Made Up', trophyPins: null, timezone: 'America/Halifax' }]).then(ok, no)
      : () => proxy),
  })
  return proxy
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: ME, timezone: 'Pacific/Auckland' } }) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ getFriendIds: async () => [FRIEND] }) }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({ select: chain, execute: async () => ({ rows: [{ total: 0 }] }) }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/achievements', () => ({
  computeAchievements: async (userId: string, tz: string) => {
    calls.push([userId, tz])
    return { level: 1, levelLabel: 'x', xp: 1, currentLevelXp: 0, nextLevelXp: 2, lifetimeStats: { sessions: 0, totalVolumeKg: 0, bestStreak: 0 }, achievements: [] }
  },
}))

async function get(userId: string) {
  asked = userId
  calls.length = 0
  const { GET } = await import('../[userId]/route')
  const res = await GET(new Request(`http://localhost/api/profile/${userId}`), { params: Promise.resolve({ userId }) })
  expect(res.status).toBe(200)
  return calls
}

describe('GET /api/profile/[userId] badge timezone (#5011)', () => {
  it("counts a friend's badges in the friend's timezone, whatever the viewer's is", async () => {
    expect(await get(FRIEND)).toEqual([[FRIEND, 'America/Halifax']])
  })

  it('counts your own in yours, as before', async () => {
    expect(await get(ME)).toEqual([[ME, 'Pacific/Auckland']])
  })
})
