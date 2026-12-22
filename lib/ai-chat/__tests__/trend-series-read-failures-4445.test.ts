// #4445. A calorie-estimate read that fails alone (plan meal answers here) must not read as an intake of 0:
// the Coach's energy reads answer { error }, while every caller that passes no collector (the weekly summary,
// the Body screen) gets exactly what it got before. Made-up people and numbers; the repository is a fake and
// no model is called.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { trendSeries, trendSeriesInput, type TrendSeriesInput } from '../trend-series'
import { z } from 'zod'
const trendSeriesInputSchema = () => z.toJSONSchema(trendSeriesInput())
import { computeEnergyBalance, countedEstimatesFor, countedEstimatesForRange } from '@/lib/health/energy-balance-service'

const TZ = 'Australia/Brisbane'
const ME = '00000000-0000-4000-8000-000000004445'
const TODAY = '2026-12-09'
const input = (o: Partial<TrendSeriesInput> & Pick<TrendSeriesInput, 'metric' | 'bucket'>): TrendSeriesInput =>
  ({ days: null, fromDate: null, toDate: null, byMuscle: null, ...o })

const plan = { variants: [{ meals: [{ id: 'pm-dinner', mealTypeId: 'm-dinner', suggestedTime: null }] }] }
const estimated = [{ planMealId: 'pm-dinner', answer: 'estimated', estCalories: 650, logDate: '' }]

/** Every read answers empty unless the test says otherwise; `failAnswersOn` makes plan meal answers throw for those days (all days when null). */
function fake(o: { failAnswersOn?: string[] | null; answersOn?: string[]; foodKcal?: number } = {}): WorkoutRepository {
  const known: Record<string, unknown> = {
    listFoodLogsSummary: async () => (o.foodKcal ? [{ date: TODAY, calories: o.foodKcal, proteinG: 40, carbsG: 60, fatG: 20 }] : []),
    listPlanMealAnswers: async (_u: string, date: string) => {
      if (o.failAnswersOn === null || o.failAnswersOn?.includes(date)) throw new Error('plan_meal_answers is down')
      return (o.answersOn ?? []).includes(date) ? estimated.map(a => ({ ...a, logDate: date })) : []
    },
    listPlanMealAnswersRange: async (_u: string, from: string, to: string) => {
      if (o.failAnswersOn === null || o.failAnswersOn?.some(d => d >= from && d <= to)) throw new Error('plan_meal_answers is down')
      return (o.answersOn ?? []).filter(d => d >= from && d <= to).map(d => ({ ...estimated[0], logDate: d }))
    },
    getActiveMealPlan: async () => plan,
    listMealTypes: async () => [{ id: 'm-dinner', name: 'Dinner' }],
    listFoodLogs: async () => [],
    getNutritionTargets: async () => null,
    getUserGoals: async () => null,
    getUserById: async () => ({ heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male', fitnessGoal: null }),
    getBodyFatCalibration: async () => null,
    getLatestMeasuredRmr: async () => null,
    getAvgBpmBySession: async () => new Map(),
    getWorkoutSessionsFrom: async () => [],
    listBodyMetrics: async () => [{ date: TODAY, weightKg: 80, steps: 5000 }],
    listDoseHistory: async () => ({ logs: [], courses: [] }),
  }
  return new Proxy(known, {
    get: (t, k: string) => k === 'then' ? undefined : t[k] ?? (async () => []),
  }) as unknown as WorkoutRepository
}

const run = (repo: WorkoutRepository, i: TrendSeriesInput) => trendSeries(repo, ME, TZ, TODAY, i)
const errorOf = (r: Awaited<ReturnType<typeof run>>) => ('error' in r ? r.error : null)

describe('the Coach energy reads when the plan meal answers fail alone', () => {
  for (const metric of ['eaten_vs_burned', 'calories_burned'] as const) {
    it(`${metric} answers an error when every day's answers fail`, async () => {
      const r = await run(fake({ failAnswersOn: null }), input({ metric, bucket: 'day', days: 14 }))
      expect(errorOf(r)).toBe('Could not read that series just now.')
    })

    it(`${metric} answers an error when one day of fourteen fails`, async () => {
      const r = await run(fake({ failAnswersOn: ['2026-12-03'] }), input({ metric, bucket: 'day', days: 14 }))
      expect(errorOf(r)).toBe('Could not read that series just now.')
    })

    it(`${metric} answers rows when nothing fails`, async () => {
      const r = await run(fake({ answersOn: ['2026-12-03'] }), input({ metric, bucket: 'day', days: 14 }))
      expect(errorOf(r)).toBeNull()
    })
  }

  it('calories_eaten answers an error when the estimate range read fails', async () => {
    const r = await run(fake({ failAnswersOn: null }), input({ metric: 'calories_eaten', bucket: 'day', days: 14 }))
    expect(errorOf(r)).toBe('Could not read that series just now.')
  })

  it('calories_eaten answers an error when one day of fourteen fails', async () => {
    const r = await run(fake({ failAnswersOn: ['2026-12-03'] }), input({ metric: 'calories_eaten', bucket: 'day', days: 14 }))
    expect(errorOf(r)).toBe('Could not read that series just now.')
  })

  it('a day with a 650 kcal estimate reads 650 when the reads answer', async () => {
    const r = await run(fake({ answersOn: [TODAY] }), input({ metric: 'calories_eaten', bucket: 'day', days: 14 }))
    if ('error' in r) throw new Error(r.error)
    expect(r.rows.find(x => x.date === TODAY)?.totalEatenKcal).toBe(650)
  })
})

describe('a caller with no collector is unchanged', () => {
  it('computeEnergyBalance gives the same result with and without a collector, and as with no estimate at all', async () => {
    const failing = fake({ failAnswersOn: null, foodKcal: 500 })
    const seen: string[] = []
    const plain = await computeEnergyBalance(failing, ME, TZ, TODAY)
    const told = await computeEnergyBalance(failing, ME, TZ, TODAY, r => { seen.push(r) })
    const noEstimate = await computeEnergyBalance(fake({ foodKcal: 500 }), ME, TZ, TODAY)
    expect(told).toEqual(plain)
    expect(plain).toEqual(noEstimate)
    expect(plain.balance?.intakeKcal).toBe(500)
    expect(seen).toEqual(['meal estimates'])
  })

  it('countedEstimatesFor and countedEstimatesForRange still answer no estimate, and tell a collector', async () => {
    const failing = fake({ failAnswersOn: null })
    const seen: string[] = []
    expect(await countedEstimatesFor(failing, ME, TODAY)).toEqual([])
    expect(await countedEstimatesFor(failing, ME, TODAY, undefined, r => { seen.push(r) })).toEqual([])
    const range = await countedEstimatesForRange(failing, ME, [TODAY, shiftDateStr(TODAY, -1)], undefined, r => { seen.push(r) })
    expect([...range]).toEqual([[TODAY, []], [shiftDateStr(TODAY, -1), []]])
    expect(seen).toEqual(['meal estimates', 'meal estimates'])
  })

  it('a healthy read tells the collector nothing and returns the estimate', async () => {
    const seen: string[] = []
    const rows = await countedEstimatesFor(fake({ answersOn: [TODAY] }), ME, TODAY, undefined, r => { seen.push(r) })
    expect(rows).toEqual([{ mealTypeId: 'm-dinner', kcal: 650 }])
    expect(seen).toEqual([])
  })
})

describe('the weekly-summary route returns what it did before', () => {
  // Three made-up people: food only, estimate only, both. Expected JSON is the output of `main` before this change.
  const people = [
    { name: 'food only', food: [{ date: TODAY, calories: 1800, proteinG: 90, carbsG: 200, fatG: 60 }], answersOn: [] as string[] },
    { name: 'estimate only', food: [], answersOn: [TODAY] },
    { name: 'both', food: [{ date: TODAY, calories: 500, proteinG: 30, carbsG: 50, fatG: 15 }], answersOn: [TODAY, shiftDateStr(TODAY, -2)] },
  ]
  const week = (rows: Array<Record<string, unknown>>) => Array.from({ length: 7 }, (_, i) => shiftDateStr(TODAY, i - 6)).map(date =>
    rows.find(r => r.date === date) ?? { date, calories: 0, proteinG: 0, carbsG: 0, fatG: 0, logged: false, isToday: date === TODAY })
  const expected: Record<string, unknown[]> = {
    'food only': week([{ date: TODAY, calories: 1800, proteinG: 90, carbsG: 200, fatG: 60, logged: true, isToday: true }]),
    'estimate only': week([{ date: TODAY, calories: 650, proteinG: 0, carbsG: 0, fatG: 0, logged: true, isToday: true }]),
    both: week([
      { date: shiftDateStr(TODAY, -2), calories: 650, proteinG: 0, carbsG: 0, fatG: 0, logged: true, isToday: false },
      { date: TODAY, calories: 1150, proteinG: 30, carbsG: 50, fatG: 15, logged: true, isToday: true },
    ]),
  }

  beforeEach(() => { vi.resetModules() })
  const routeJson = async (repo: WorkoutRepository) => {
    vi.doMock('@/auth', () => ({ auth: async () => ({ user: { id: ME, timezone: TZ } }) }))
    vi.doMock('@/lib/data', () => ({ getRepository: async () => repo }))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(dateStrMidnightInTz(TODAY, TZ).getTime() + 12 * 3_600_000))
    try {
      const { GET } = await import('@/app/api/nutrition/weekly-summary/route')
      return await (await GET()).json()
    } finally { vi.useRealTimers() }
  }

  for (const p of people) {
    it(`${p.name}: the same seven rows`, async () => {
      const repo = fake({ answersOn: p.answersOn })
      repo.listFoodLogsSummary = async () => p.food as never
      expect(await routeJson(repo)).toEqual(expected[p.name])
    })

    it(`${p.name}: with the plan meal answers failing alone, the food it has and no estimate, as before`, async () => {
      const repo = fake({ failAnswersOn: null })
      repo.listFoodLogsSummary = async () => p.food as never
      const json = await routeJson(repo)
      const foodOnly = week(p.food.map(f => ({ ...f, logged: true, isToday: f.date === TODAY })))
      expect(json).toEqual(foodOnly)
    })
  }
})

describe('what the tool text says about days', () => {
  it('says daysWithData is only 1 or 0 on by-muscle rows, which is what they hold', async () => {
    const { TREND_SERIES_DESCRIPTION } = await import('../tools')
    expect(TREND_SERIES_DESCRIPTION).toContain('on byMuscle rows 1 = had volume that week')
    // The tonnage query returns a week's total per muscle, not its days: chest on three days and back on one both read 1.
    const repo = fake()
    repo.getMuscleTonnageByWeek = async () => [
      { muscle: 'Chest', weekStart: '2026-12-07', tonnageKg: 3000 }, { muscle: 'Back', weekStart: '2026-12-07', tonnageKg: 900 },
    ]
    const r = await run(repo, input({ metric: 'training_volume', bucket: 'week', byMuscle: true, fromDate: '2026-12-07' }))
    if ('error' in r) throw new Error(r.error)
    expect(r.rows.map(x => [x.muscleName, x.daysWithData])).toEqual([['Back', 1], ['Chest', 1]])
  })

  it('says a week or month bucket starts at the Monday or 1st on or before the range start and the last is cut at the range end', () => {
    const schema = JSON.stringify(trendSeriesInputSchema())
    expect(schema).toContain('starts at the Monday or 1st on or before the range start; the last is cut at the range end (partial)')
    expect(schema).not.toContain('widens')
  })
})
