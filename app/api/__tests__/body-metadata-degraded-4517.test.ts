// #4517. /api/body-metadata names the reads it answered with an empty value (`degraded`), only when one
// failed. Made-up user and numbers; every read is a stub, no database and no model.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const TZ = 'Australia/Brisbane'
// Pinned: 2026-12-10 12:00 in Brisbane, so the answers are the same on every day the suite runs.
const NOW = new Date('2026-12-10T02:00:00Z')
const today = '2026-12-10'
const yesterday = '2026-12-09'
const state = vi.hoisted(() => ({ fails: [] as string[] }))

vi.mock('@/auth', () => ({
  auth: async () => ({ user: { id: 'u1', timezone: TZ, dateOfBirth: '1990-01-01', sex: 'male' } }),
}))
const answers = (): Record<string, unknown> => ({
  listBodyMetrics: [
    { date: today, weightKg: 80.4, steps: 6000, calories: 0 },
    { date: yesterday, weightKg: 80.9, steps: 7000, calories: 1800 },
  ],
  listFoodLogs: [{ id: 'f1', calories: 600, proteinG: 40, carbsG: 50, fatG: 20, mealTypeId: 'm1' }],
  listActivityLogs: [{ id: 'a1', date: today, activityType: 'walk', durationMin: 30, distanceKm: 2.5, steps: 3000, source: 'manual' }],
  listFoodLogsSummary: [{ date: today, calories: 600 }, { date: yesterday, calories: 2100 }],
  getWorkoutSessionsFrom: [{ id: 'w1', startedAt: new Date('2026-12-10T00:30:00Z'), completedAt: new Date('2026-12-10T01:15:00Z'), pausedSec: 0, sessionRpe: 7 }],
  getBodyFatCalibration: { offsetPct: 2, pairs: [{}], source: 'dexa' },
  getAvgBpmBySession: new Map([['w1', 120]]),
})
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => {
      if (method === 'then') return undefined
      return async (_u: string, from?: string) => {
        // The 180-day weight read and the 7-day read are one method; `weight history` fails only the wide one.
        if (method === 'listBodyMetrics' && state.fails.includes('weightHistory') && from! < '2026-12-03') throw new Error('weight history is down')
        if (state.fails.includes(method)) throw new Error(`${method} is down`)
        return method in answers() ? answers()[method] : []
      }
    },
  }),
}))

import { GET } from '@/app/api/body-metadata/route'

const get = async (query = '') => {
  const res = await GET(new NextRequest(`http://localhost/api/body-metadata${query}`))
  return { res, text: await res.text() }
}
const run = async (fails: string[], query = '') => { state.fails = fails; return get(query) }

// Which repository read each named failure comes from.
const READS: Record<string, string> = {
  food: 'listFoodLogs',
  activity: 'listActivityLogs',
  'weekly food': 'listFoodLogsSummary',
  'weight history': 'weightHistory',
  workouts: 'getWorkoutSessionsFrom',
  'body fat': 'getBodyFatCalibration',
  'heart rate': 'getAvgBpmBySession',
  movement: 'getSourceActivitySessions',
  'meal estimates': 'listMealLoggingStatusesRange',
}
const QUERIES = ['', '?overview=latest', '?days=90']
const GOLDEN = join(__dirname, 'fixtures', 'body-metadata-4517-golden.json')

describe('GET /api/body-metadata degraded (#4517)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it('with nothing failing the answer is byte-for-byte what main sent, for each query the phone sends', async () => {
    const got: Record<string, string> = {}
    for (const q of QUERIES) {
      const { res, text } = await run([], q)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(text).not.toContain('degraded')
      got[q || 'plain'] = text
    }
    // The reference was written once from `main`'s route (BODY_4517_WRITE_GOLDEN=<path>), before it changed.
    if (process.env.BODY_4517_WRITE_GOLDEN) writeFileSync(process.env.BODY_4517_WRITE_GOLDEN, JSON.stringify(got, null, 1) + '\n')
    else expect(got).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')))
  })

  for (const [name, method] of Object.entries(READS)) {
    it(`names "${name}" when that read fails, and sends nothing else new`, async () => {
      for (const q of QUERIES) {
        const { res, text } = await run([method], q)
        const body = JSON.parse(text)
        expect(body.degraded, q).toEqual([name])
        expect(res.headers.get('Cache-Control')).toBe('private, no-store')
        // Same keys as the good answer plus the mark: the figures that moved are the failed read's own.
        const ok = JSON.parse((await run([], q)).text)
        const { degraded: _d, ...rest } = body
        expect(Object.keys(rest).sort(), q).toEqual(Object.keys(ok).sort())
      }
    })
  }

  it('names every failed read once, sorted, without SQL, ids or error text', async () => {
    const { text } = await run(['listFoodLogs', 'getAvgBpmBySession', 'weightHistory', 'listFoodLogsSummary'])
    expect(JSON.parse(text).degraded).toEqual(['food', 'heart rate', 'weekly food', 'weight history'])
    expect(text).not.toMatch(/is down|select |u1/i)
  })

  it('the answer is private, no-store whether or not a read failed', async () => {
    for (const fails of [[], ['listFoodLogs']]) {
      expect((await run(fails)).res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })
})
