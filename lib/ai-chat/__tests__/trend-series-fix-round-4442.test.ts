// #4412 item 2, fix round on PR #4442. Zero is no reading; a range that ends in the past cuts a bucket short;
// the protein share is the app's own split; a failed read is an error and never SQL for the model.
// Made-up people and numbers; the repository is a fake and no model is called.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { macroShares } from '@trainingai/shared/nutrition/macro-energy'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
let failBalanceRead: string | null = null
vi.mock('@/lib/health/energy-balance-service', async orig => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async (_r: unknown, _u: string, _tz: string, date: string, onReadFailure?: (read: string) => void) => {
    if (failBalanceRead) onReadFailure?.(failBalanceRead)
    return { date, balance: failBalanceRead ? null : { intakeKcal: 2000, expenditureKcal: 2500 } }
  },
}))
// A day with only a calorie estimate: counted calories, no food row, no macros.
vi.mock('@/lib/health/counted-nutrition', async () => {
  const { countedNutritionByDay } = await vi.importActual<typeof import('@/lib/health/counted-nutrition')>('@/lib/health/counted-nutrition')
  return {
    countedNutritionByDay: async (repo: WorkoutRepository, u: string, from: string, to: string) => {
      const base = await countedNutritionByDay(repo, u, from, to)
      if (from <= '2026-12-04' && to >= '2026-12-04') base.set('2026-12-04', { date: '2026-12-04', calories: 650, proteinG: 0, carbsG: 0, fatG: 0 })
      return base
    },
  }
})

import { trendSeries, type TrendSeriesInput } from '../trend-series'

const TZ = 'Australia/Brisbane'
const ME = '00000000-0000-4000-8000-0000000000a1'
const TODAY = '2026-12-09' // a Wednesday
const input = (o: Partial<TrendSeriesInput> & Pick<TrendSeriesInput, 'metric' | 'bucket'>): TrendSeriesInput =>
  ({ days: null, fromDate: null, toDate: null, byMuscle: null, ...o })
const noon = (day: string) => new Date(dateStrMidnightInTz(day, TZ).getTime() + 12 * 3_600_000)

interface Data {
  metrics?: Array<Record<string, unknown>>
  food?: Array<{ date: string; calories: number; proteinG: number; carbsG: number; fatG: number }>
  sessions?: Array<{ startedAt: Date; exercises: Array<{ volume: number }> }>
  activityFails?: boolean
  metricsFail?: Error
  sleep?: Array<Record<string, unknown>>
}
const fake = (d: Data): WorkoutRepository => ({
  listBodyMetrics: async () => { if (d.metricsFail) throw d.metricsFail; return d.metrics ?? [] },
  listActivityLogs: async () => { if (d.activityFails) throw new Error('activity table is down'); return [] },
  listSleepSessions: async () => d.sleep ?? [],
  listFoodLogsSummary: async () => d.food ?? [],
  listMealLoggingStatusesRange: async () => [],
  listPlanMealAnswersRange: async () => [],
  getWorkoutSessionsFrom: async (_u: string, from: Date) => (d.sessions ?? []).filter(s => s.startedAt >= from),
}) as unknown as WorkoutRepository
const run = (d: Data, i: TrendSeriesInput) => trendSeries(fake(d), ME, TZ, TODAY, i)
const rowsOf = async (d: Data, i: TrendSeriesInput) => { const r = await run(d, i); if ('error' in r) throw new Error(r.error); return r.rows }

beforeEach(() => { failBalanceRead = null })

describe('zero is not a reading', () => {
  it('a weight, HRV or resting heart rate of 0 is left out, not averaged in', async () => {
    const metrics = [
      { date: '2026-12-01', weightKg: 80, hrvMs: 50, restingHeartRate: 55 },
      { date: '2026-12-02', weightKg: 0, hrvMs: 0, restingHeartRate: 0 },
      { date: '2026-12-03', weightKg: 82, hrvMs: 60, restingHeartRate: 57 },
    ]
    const w = await rowsOf({ metrics }, input({ metric: 'weight', bucket: 'week', fromDate: '2026-11-30', toDate: '2026-12-06' }))
    expect(w[0]).toMatchObject({ avgWeightKg: 81, daysWithData: 2 })
    expect((await rowsOf({ metrics }, input({ metric: 'hrv', bucket: 'week', fromDate: '2026-11-30', toDate: '2026-12-06' })))[0]).toMatchObject({ avgHrvMs: 55, daysWithData: 2 })
    expect((await rowsOf({ metrics }, input({ metric: 'resting_hr', bucket: 'week', fromDate: '2026-11-30', toDate: '2026-12-06' })))[0]).toMatchObject({ avgRestingHrBpm: 56, daysWithData: 2 })
    const day = await rowsOf({ metrics }, input({ metric: 'weight', bucket: 'day', fromDate: '2026-12-02', toDate: '2026-12-02' }))
    expect(day[0]).toMatchObject({ avgWeightKg: null, daysWithData: 0 })
  })
})

describe('a range that ends in the past', () => {
  const steps = Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, steps: 1000 }))
  it('marks the week and the month it cuts short as partial', async () => {
    const w = await rowsOf({ metrics: steps }, input({ metric: 'steps', bucket: 'week', fromDate: '2026-11-09', toDate: '2026-11-18' }))
    expect(w.map(r => [r.date, r.partial, r.daysWithData])).toEqual([['2026-11-09', false, 7], ['2026-11-16', true, 3]])
    const m = await rowsOf({ metrics: steps }, input({ metric: 'steps', bucket: 'month', fromDate: '2026-11-01', toDate: '2026-11-10' }))
    expect(m[0]).toMatchObject({ period: '2026-11', partial: true, daysWithData: 10 })
  })
  it('a whole bucket that ended before today is not partial', async () => {
    const w = await rowsOf({ metrics: steps }, input({ metric: 'steps', bucket: 'week', fromDate: '2026-11-09', toDate: '2026-11-22' }))
    expect(w.map(r => r.partial)).toEqual([false, false])
  })
  it('training volume ignores sessions after the range, as steps do', async () => {
    const sessions = [
      { startedAt: noon('2026-11-23'), exercises: [{ volume: 1000 }] },
      { startedAt: noon('2026-11-25'), exercises: [{ volume: 2000 }] },
      { startedAt: noon('2026-11-27'), exercises: [{ volume: 4000 }] },
    ]
    const [row] = await rowsOf({ sessions }, input({ metric: 'training_volume', bucket: 'week', fromDate: '2026-11-23', toDate: '2026-11-25' }))
    expect(row).toMatchObject({ date: '2026-11-23', totalVolumeKg: 3000, daysWithData: 2, partial: true })
  })
})

describe('protein share and a day with only an estimate', () => {
  const food = [{ date: '2026-12-06', calories: 2000, proteinG: 150, carbsG: 200, fatG: 60 }]
  const range = { fromDate: '2026-12-04', toDate: '2026-12-06' }
  it('the share is macroShares, not protein over the calories entered', async () => {
    const rows = await rowsOf({ food }, input({ metric: 'protein_share', bucket: 'day', ...range }))
    const expected = Number((macroShares(food[0]).protein * 100).toFixed(1))
    expect(rows.find(r => r.date === '2026-12-06')?.proteinSharePct).toBe(expected)
    expect(expected).not.toBe(Number(((150 * 4) / 2000 * 100).toFixed(1)))
  })
  it('an estimate-only day has no protein and no share (null, not 0); calories eaten still counts it', async () => {
    const share = await rowsOf({ food }, input({ metric: 'protein_share', bucket: 'day', ...range }))
    expect(share.find(r => r.date === '2026-12-04')).toMatchObject({ proteinSharePct: null, daysWithData: 0 })
    const protein = await rowsOf({ food }, input({ metric: 'protein', bucket: 'day', ...range }))
    expect(protein.find(r => r.date === '2026-12-04')).toMatchObject({ avgProteinG: null })
    expect(protein.find(r => r.date === '2026-12-06')).toMatchObject({ avgProteinG: 150 })
    const eaten = await rowsOf({ food }, input({ metric: 'calories_eaten', bucket: 'day', ...range }))
    expect(eaten.find(r => r.date === '2026-12-04')).toMatchObject({ totalEatenKcal: 650 })
  })
  it('an imported protein still fills a day with no food logged', async () => {
    const rows = await rowsOf({ food, metrics: [{ date: '2026-12-05', proteinG: 90 }] }, input({ metric: 'protein', bucket: 'day', ...range }))
    expect(rows.find(r => r.date === '2026-12-05')).toMatchObject({ avgProteinG: 90 })
  })
})

describe('nothing thrown reaches the model', () => {
  const sql = new Error('Failed query: select "id", "user_id" from "body_metrics" where "user_id" = $1 params: 00000000-0000-4000-8000-0000000000a1,2026-12-04')
  const reply = { error: 'Could not read that series just now.' }
  it('a database error becomes a plain error with no SQL, parameters or id', async () => {
    const out = await run({ metricsFail: sql }, input({ metric: 'weight', bucket: 'day' }))
    expect(out).toEqual(reply)
    expect(JSON.stringify(out)).not.toMatch(/select|params|0000-4000/i)
  })
  it('the log keeps the reason, and an error that cannot be serialised still does not escape', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await run({ metricsFail: sql }, input({ metric: 'weight', bucket: 'day' }))).toEqual(reply)
      const line = logged.mock.calls.map(c => String(c[0])).join(' ')
      expect(line).toContain('Failed query')
      expect(line).toContain('body_metrics')
      expect(line).toContain('[trend-series] read failed')
      const circular: Record<string, unknown> = { message: 'driver failed' }
      circular.self = circular
      expect(await run({ metricsFail: circular as unknown as Error }, input({ metric: 'weight', bucket: 'day' }))).toEqual(reply)
    } finally {
      logged.mockRestore()
    }
  })
  it('a bad timezone on a direct call is the same plain error', async () => {
    const out = await trendSeries(fake({ sleep: [{ id: 's1', userId: ME, date: '2026-12-08', sleepStart: new Date('2026-12-07T13:00:00Z'), sleepEnd: new Date('2026-12-07T21:00:00Z'), durationHours: 8, efficiency: 90, createdAt: new Date('2026-12-07T21:00:00Z') }] }), ME, 'Not/AZone', TODAY, input({ metric: 'sleep_duration', bucket: 'week' }))
    expect(out).toEqual(reply)
  })
})

describe('a failed read is an error, not "nothing logged"', () => {
  it('calories burned and eaten against burned answer an error when the balance lost a read', async () => {
    failBalanceRead = 'food'
    expect(await run({}, input({ metric: 'calories_burned', bucket: 'day', days: 3 }))).toEqual({ error: 'Could not read that series just now.' })
    expect(await run({}, input({ metric: 'eaten_vs_burned', bucket: 'day', days: 3 }))).toEqual({ error: 'Could not read that series just now.' })
  })
  it('a balance that read everything is a series as before', async () => {
    const rows = await rowsOf({}, input({ metric: 'eaten_vs_burned', bucket: 'day', days: 2 }))
    expect(rows.map(r => [r.eatenKcal, r.burnedKcal])).toEqual([[2000, 2500], [2000, 2500]])
  })
  it('steps no longer turns a failed activity read into a lower total', async () => {
    expect(await run({ activityFails: true, metrics: [{ date: '2026-12-08', steps: 5000 }] }, input({ metric: 'steps', bucket: 'day', days: 3 })))
      .toEqual({ error: 'Could not read that series just now.' })
  })
})

describe('days left empty for the two energy metrics', () => {
  it('reads 14 days, not an error', async () => {
    for (const metric of ['calories_burned', 'eaten_vs_burned'] as const) {
      const rows = await rowsOf({}, input({ metric, bucket: 'day' }))
      expect(rows).toHaveLength(14)
      expect(rows[13].date).toBe(TODAY)
    }
  })
})
