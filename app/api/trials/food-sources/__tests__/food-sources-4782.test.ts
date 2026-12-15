/**
 * #4782 `GET /api/trials/food-sources`. Made-up accounts and foods only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Item = { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null; quantity: number; logs: number }
const totalsBy: Record<string, { days: number; items: Item[] }> = {}
const seen: { args?: unknown[] } = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false
let repoThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    foodItemTotals: async (...args: unknown[]) => {
      if (repoThrows) throw new Error('db down')
      seen.args = args
      return totalsBy[args[0] as string] ?? { days: 0, items: [] }
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/food-sources/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/food-sources${qs}`)
const item = (name: string, proteinG: number, fiberG: number | null, quantity = 1, logs = 1): Item => ({ name, brand: null, servingSizeG: 100, calories: 100, proteinG, carbsG: 5, fatG: 2, fiberG, quantity, logs })

describe('GET /api/trials/food-sources', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    repoThrows = false
    for (const k of Object.keys(totalsBy)) delete totalsBy[k]
  })
  afterEach(() => { vi.useRealTimers() })

  it('answers private, no-store on 200, 401, 429, 400 and 500', async () => {
    expect((await GET(req())).headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = null
    const denied = await GET(req())
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = false
    const limited = await GET(req())
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
    allowed = true
    const bad = await GET(req('?days=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter', 'repo'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      repoThrows = which === 'repo'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })

  it('bounds days to 7 to 30 and reads the days ending yesterday in the person’s zone', async () => {
    for (const bad of ['6', '31', '7.5', '-1', '0']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=7'))).status).toBe(200)
    await GET(req())
    // 02:00Z is 12:00 local on 2026-11-20, so yesterday is the 19th and 30 days end there.
    expect(seen.args).toEqual(['acct-a', '2026-10-21', '2026-11-19'])
  })

  it('answers only totals per food: names, grams, shares and counts, with no log, time, meal or id', async () => {
    totalsBy['acct-a'] = { days: 12, items: [item('Oats', 5, 4, 3, 2), item('Eggs', 12, null, 1, 1)] }
    const body = await (await GET(req())).json()
    expect(body).toEqual({
      from: '2026-10-21',
      to: '2026-11-19',
      days: 12,
      protein: { totalG: 27, top: [
        { name: 'Oats', brand: null, grams: 15, sharePct: (15 / 27) * 100, logs: 2 },
        { name: 'Eggs', brand: null, grams: 12, sharePct: (12 / 27) * 100, logs: 1 },
      ] },
      fibre: { totalG: 12, top: [{ name: 'Oats', brand: null, grams: 12, sharePct: 100, logs: 2 }], logsWithoutFibre: 1 },
    })
  })

  it('asks only for the session’s own account, whatever the URL says', async () => {
    totalsBy['acct-b'] = { days: 3, items: [item('Secret food', 30, 3)] }
    const body = await (await GET(req())).json()
    expect(body.days).toBe(0)
    expect(JSON.stringify(body)).not.toContain('Secret')
    expect((seen.args as unknown[])[0]).toBe('acct-a')
    expect((await GET(req('?userId=acct-b'))).status).toBe(400)
  })
})
