/**
 * #4821 `GET /api/trials/usual-foods`. Made-up accounts and foods only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type FoodRow = { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; quantities: number[] }
const rowsBy: Record<string, { foods: FoodRow[]; meals: { name: string; proteins: number[] }[] }> = {}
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
    usualFoodLogs: async (...args: unknown[]) => {
      if (repoThrows) throw new Error('db down')
      seen.args = args
      return rowsBy[args[0] as string] ?? { foods: [], meals: [] }
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/usual-foods/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/usual-foods${qs}`)
const food = (name: string, quantities: number[]): FoodRow => ({ name, brand: null, servingSizeG: 100, calories: 100, proteinG: 10, carbsG: 5, fatG: 2, quantities })

describe('GET /api/trials/usual-foods', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    repoThrows = false
    for (const k of Object.keys(rowsBy)) delete rowsBy[k]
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

  it('bounds days to 7 to 60, refuses an unknown parameter, and reads the days ending today in the person’s zone', async () => {
    for (const bad of ['6', '61', '7.5', '-1', '0']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=7&owner=acct-b'))).status).toBe(400)
    expect((await GET(req('?days=7'))).status).toBe(200)
    await GET(req())
    // 02:00Z is 12:00 local on 2026-11-20, so 60 days end today.
    expect(seen.args).toEqual(['acct-a', '2026-09-22', '2026-11-20'])
  })

  it('reads only the session’s own user, whatever the request says', async () => {
    rowsBy['acct-a'] = { foods: [food('Test oats', [1])], meals: [] }
    rowsBy['acct-b'] = { foods: [food('Other food', [1])], meals: [] }
    const body = await (await GET(req())).json()
    expect(body.foods.map((f: { name: string }) => f.name)).toEqual(['Test oats'])
    expect(seen.args?.[0]).toBe('acct-a')
  })

  it('answers one line per food and per saved meal with the usual portion and a count, and nothing per log', async () => {
    rowsBy['acct-a'] = {
      foods: [food('Test yogurt', [2, 2, 3]), food('Test whey', [1, 1])],
      meals: [{ name: 'Test bowl', proteins: [38, 41, 44] }],
    }
    const body = await (await GET(req())).json()
    expect(body).toEqual({
      from: '2026-09-22',
      to: '2026-11-20',
      foods: [
        { name: 'Test yogurt', brand: null, servingSizeG: 100, usualQuantity: 2, usualGrams: 200, usualProteinG: 20, logs: 3 },
        { name: 'Test whey', brand: null, servingSizeG: 100, usualQuantity: 1, usualGrams: 100, usualProteinG: 10, logs: 2 },
      ],
      meals: [{ name: 'Test bowl', usualProteinG: 41, logs: 3 }],
    })
    expect(JSON.stringify(body)).not.toMatch(/quantities|proteins|loggedAt|mealType|"id"/)
  })
})
