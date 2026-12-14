/**
 * #4612 weekly reality check: `GET /api/nutrition/counted-days`. Made-up accounts and numbers only.
 * The route reads `countedNutritionByDay` like `/api/nutrition/weekly-summary` does, so the two must
 * agree on every day they share, and one account's days never reach another.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
type Food = { date: string; calories: number; proteinG: number; carbsG: number; fatG: number }
const foodByUser: Record<string, Food[]> = {}
const checkinsByUser: Record<string, { logDate: string; foodLoggingCompletedAt: Date | null }[]> = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    listFoodLogsSummary: async (u: string, from: string, to: string) =>
      (foodByUser[u] ?? []).filter(r => r.date >= from && r.date <= to),
    listDayCheckins: async (u: string, from: string, to: string, phase: string) => {
      expect(phase).toBe('evening')
      return (checkinsByUser[u] ?? []).filter(c => c.logDate >= from && c.logDate <= to)
    },
    listMealLoggingStatusesRange: async () => [],
    listPlanMealAnswersRange: async () => [],
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET as getCounted } from '@/app/api/nutrition/counted-days/route'
import { GET as getWeekly } from '@/app/api/nutrition/weekly-summary/route'

const call = (qs = '?days=14') => getCounted(new Request(`http://localhost/api/nutrition/counted-days${qs}`))

describe('GET /api/nutrition/counted-days', () => {
  let today: string
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z')) // local midday in Brisbane
    today = todayInTz(TZ)
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    for (const k of Object.keys(foodByUser)) delete foodByUser[k]
    for (const k of Object.keys(checkinsByUser)) delete checkinsByUser[k]
  })
  afterEach(() => { vi.useRealTimers() })

  it('answers private, no-store JSON when auth or the rate limiter throws', async () => {
    sessionUser = { id: 'acct-a', timezone: TZ }
    for (const which of ['auth', 'limiter'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      const res = await call()
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(typeof (await res.json()).error).toBe('string')
    }
  })

  it('is session-only, private and no-store on every answer', async () => {
    sessionUser = null
    const denied = await call()
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a', timezone: TZ }
    const ok = await call()
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
    allowed = false
    const limited = await call()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('validates days as a whole number from 7 to 56 (#4734) and drops unknown keys', async () => {
    for (const bad of ['', '?days=6', '?days=57', '?days=abc', '?days=9.5']) {
      const res = await call(bad)
      expect(res.status, bad).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
    const res = await call('?days=7&owner=acct-b&extra=1')
    expect(res.status).toBe(200)
    expect(await res.json()).toHaveLength(8)
    const wide = await call('?days=56')
    expect(wide.status).toBe(200)
    expect(await wide.json()).toHaveLength(57)
  })

  it('returns the N days ending yesterday and then today, flagged, with whether logging is complete', async () => {
    const yesterday = shiftDateStr(today, -1)
    foodByUser['acct-a'] = [{ date: yesterday, calories: 2100, proteinG: 120, carbsG: 200, fatG: 70 }]
    checkinsByUser['acct-a'] = [
      { logDate: yesterday, foodLoggingCompletedAt: new Date('2026-12-08T11:00:00Z') },
      { logDate: shiftDateStr(today, -3), foodLoggingCompletedAt: null },
    ]
    const rows = await (await call('?days=7')).json()
    expect(rows.map((r: { date: string }) => r.date)).toEqual(
      Array.from({ length: 8 }, (_, i) => shiftDateStr(today, i - 7)),
    )
    const last = rows.at(-1)
    expect(last).toMatchObject({ date: today, isToday: true })
    expect(rows.filter((r: { isToday: boolean }) => r.isToday)).toHaveLength(1)
    expect(rows.at(-2)).toEqual({
      date: yesterday, isToday: false, calories: 2100, proteinG: 120, foodLoggingComplete: true,
    })
    // A day with nothing logged is a gap (null), never a zero; a check-in without the mark is not complete.
    expect(rows[0]).toEqual({ date: shiftDateStr(today, -7), isToday: false, calories: null, proteinG: null, foodLoggingComplete: false })
  })

  it('never shows another account’s days', async () => {
    const yesterday = shiftDateStr(today, -1)
    foodByUser['acct-a'] = [{ date: yesterday, calories: 1800, proteinG: 90, carbsG: 0, fatG: 0 }]
    foodByUser['acct-b'] = [{ date: yesterday, calories: 3300, proteinG: 200, carbsG: 0, fatG: 0 }]
    checkinsByUser['acct-b'] = [{ logDate: yesterday, foodLoggingCompletedAt: new Date('2026-12-08T11:00:00Z') }]
    const rows = await (await call()).json()
    const row = rows.find((r: { date: string }) => r.date === yesterday)
    expect(row.calories).toBe(1800)
    expect(row.foodLoggingComplete).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('3300')
  })

  it('counts every shared day exactly as weekly-summary does', async () => {
    foodByUser['acct-a'] = Array.from({ length: 10 }, (_, i) => ({
      date: shiftDateStr(today, -i), calories: 1500 + i * 37, proteinG: 80 + i, carbsG: 150, fatG: 50,
    }))
    const counted = await (await call()).json()
    const weekly = await (await getWeekly()).json()
    const byDate = new Map(counted.map((r: { date: string }) => [r.date, r]))
    let shared = 0
    for (const day of weekly as { date: string; logged: boolean; calories: number; proteinG: number }[]) {
      const row = byDate.get(day.date) as { calories: number | null; proteinG: number | null } | undefined
      expect(row).toBeDefined()
      shared += 1
      expect(row!.calories).toBe(day.logged ? day.calories : null)
      expect(row!.proteinG).toBe(day.logged ? day.proteinG : null)
    }
    expect(shared).toBe(7)
  })
})
