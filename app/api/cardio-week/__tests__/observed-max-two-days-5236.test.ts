// #5236. The hub's two 30-day maxima follow the 90-day verdict: with two days above the expected
// maximum in the 90 days nothing is left out of a 30-day window, even one holding only one of them.
// Made-up account and numbers; every read is a stub.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/auth', () => ({
  auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005236', timezone: 'Australia/Brisbane' } }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

let vouched = false
let asked: (number | undefined)[] = []
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) => {
      if (method === 'getObservedHrProfile') {
        asked.push(args[4] as number | undefined)
        return { avg: null, max: null, min: null, sampleCount: 0, isReliable: false, ...(vouched ? { aboveExpectedVouched: true } : {}) }
      }
      if (method === 'getUserById') return { id: 'u', dateOfBirth: null }
      return method === 'getActiveRunningPlan' || method === 'getUserGoals' ? null : []
    },
  }),
}))

beforeEach(() => { asked = [] })

describe('cardio-week observed windows', () => {
  it('leave a lone day above the expected maximum out', async () => {
    vouched = false
    const { GET } = await import('../route')
    await GET()
    expect(asked).toEqual([190, 190, 190])
  })

  it('leave nothing out once the 90 days hold two such days', async () => {
    vouched = true
    const { GET } = await import('../route')
    await GET()
    expect(asked).toEqual([190, undefined, undefined])
  })
})
