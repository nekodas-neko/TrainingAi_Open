/**
 * #4913 `GET /api/trials/nutrient-days`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Read = { days: Record<string, unknown>[]; slots: Record<string, unknown>[] }
const readsBy: Record<string, Read> = {}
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
    nutrientDaysAndSlots: async (...args: unknown[]) => {
      if (repoThrows) throw new Error('db down')
      seen.args = args
      return readsBy[args[0] as string] ?? { days: [], slots: [] }
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/nutrient-days/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/nutrient-days${qs}`)
const day = (date: string, over: Record<string, unknown> = {}) => ({
  date, logs: 2, fibreG: 6, fibreLogs: 2, sugarG: null, sugarLogs: 0, sodiumMg: 300, sodiumLogs: 1, satFatG: 2.25, satFatLogs: 2, ...over,
})

describe('GET /api/trials/nutrient-days', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true; authThrows = false; limitThrows = false; repoThrows = false
    for (const k of Object.keys(readsBy)) delete readsBy[k]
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
    expect((await GET(req())).status).toBe(429)
    allowed = true
    const bad = await GET(req('?days=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter', 'repo'] as const) {
      authThrows = which === 'auth'; limitThrows = which === 'limiter'; repoThrows = which === 'repo'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })

  it('limits the rate before it reads the query', async () => {
    allowed = false
    expect((await GET(req('?days=x'))).status).toBe(429)
  })

  it('bounds days to 7 to 30, refuses unknown and repeated keys, and ends the window yesterday in the person’s zone', async () => {
    for (const bad of ['6', '31', '7.5', '-1', '0']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=7&days=30'))).status).toBe(400)
    expect((await GET(req('?days=7&x=1'))).status).toBe(400)
    expect((await GET(req('?days=7'))).status).toBe(200)
    expect(seen.args).toEqual(['acct-a', '2026-11-13', '2026-11-19'])
    await GET(req())
    // 02:00Z is 12:00 local on the 20th, so yesterday is the 19th and 30 days end there.
    expect(seen.args).toEqual(['acct-a', '2026-10-21', '2026-11-19'])
  })

  it('answers every day of the window, keeps a missing nutrient missing, and averages a slot over its logged days', async () => {
    readsBy['acct-a'] = {
      days: [day('2026-11-19'), day('2026-11-18', { fibreG: null, fibreLogs: 0 })],
      slots: [
        { date: '2026-11-19', slotId: 's1', name: 'Breakfast', sortOrder: 0, kcal: 400 },
        { date: '2026-11-18', slotId: 's1', name: 'Breakfast', sortOrder: 0, kcal: 500 },
        { date: '2026-11-19', slotId: 's2', name: 'Dinner', sortOrder: 2, kcal: 700 },
      ],
    }
    const body = await (await GET(req('?days=7'))).json()
    expect(body.from).toBe('2026-11-13')
    expect(body.to).toBe('2026-11-19')
    expect(body.days).toHaveLength(7)
    expect(body.days[6]).toEqual({
      date: '2026-11-19', logs: 2,
      fibre: { total: 6, logsWithValue: 2 }, sugar: { total: null, logsWithValue: 0 },
      sodium: { total: 300, logsWithValue: 1 }, satFat: { total: 2.3, logsWithValue: 2 },
    })
    expect(body.days[5].fibre).toEqual({ total: null, logsWithValue: 0 })
    expect(body.days[0]).toEqual({ date: '2026-11-13', logs: 0, fibre: { total: null, logsWithValue: 0 }, sugar: { total: null, logsWithValue: 0 }, sodium: { total: null, logsWithValue: 0 }, satFat: { total: null, logsWithValue: 0 } })
    expect(body.slots).toEqual([{ name: 'Breakfast', avgKcal: 450, days: 2 }, { name: 'Dinner', avgKcal: 700, days: 1 }])
    expect(JSON.stringify(body)).not.toMatch(/slotId|s1|s2/)
  })

  it('never shows one account another’s foods, whatever the URL says', async () => {
    readsBy['acct-a'] = { days: [day('2026-11-19', { fibreG: 5, fibreLogs: 1 })], slots: [{ date: '2026-11-19', slotId: 'a1', name: 'Mine', sortOrder: 0, kcal: 300 }] }
    readsBy['acct-b'] = { days: [day('2026-11-19', { fibreG: 99, fibreLogs: 9 })], slots: [{ date: '2026-11-19', slotId: 'b1', name: 'Secret slot', sortOrder: 0, kcal: 9999 }] }
    const asA = await (await GET(req())).json()
    expect(seen.args![0]).toBe('acct-a')
    expect(JSON.stringify(asA)).not.toMatch(/Secret|9999|"total":99/)
    expect((await GET(req('?userId=acct-b'))).status).toBe(400)
    sessionUser = { id: 'acct-b', timezone: TZ }
    const asB = await (await GET(req())).json()
    expect(seen.args![0]).toBe('acct-b')
    expect(JSON.stringify(asB)).not.toContain('Mine')
    expect(asB.slots).toEqual([{ name: 'Secret slot', avgKcal: 9999, days: 1 }])
  })

  it('answers an empty history as empty days and no slots', async () => {
    const body = await (await GET(req())).json()
    expect(body.days).toHaveLength(30)
    expect(body.days.every((d: { logs: number }) => d.logs === 0)).toBe(true)
    expect(body.slots).toEqual([])
  })
})
