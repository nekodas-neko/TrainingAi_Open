// #4412 item 2. The trend series the Coach reads for what people ask to see: a weekly average, a weekly
// total, calories in against out. Made-up people and numbers; the repository is a fake and no model is called.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { READINESS_MODEL_VERSION } from '@trainingai/shared/health/readiness-composite'
import { sleepAverages } from '@trainingai/shared/profile/measured-overview'
import { macroShares } from '@trainingai/shared/nutrition/macro-energy'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
// The balance every screen shows is its own function with its own suite; here it answers per day.
const balances = new Map<string, { intakeKcal: number; expenditureKcal: number }>()
const balanceCalls: string[] = []
vi.mock('@/lib/health/energy-balance-service', async orig => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async (_r: unknown, _u: string, _tz: string, date: string) => {
    balanceCalls.push(date)
    const b = balances.get(date)
    return b ? { date, balance: b } : { date, balance: null }
  },
}))

import {
  bucketStarts, bucketStart, trendSeries, trendSeriesInput, MAX_TREND_DAYS, NUTRITION_TREND_METRICS, TREND_METRICS,
  type TrendSeriesInput, type TrendSeriesResult,
} from '../trend-series'

const BNE = 'Australia/Brisbane'
const LAX = 'America/Los_Angeles'
const ME = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const TODAY = '2026-12-09' // a Wednesday

const input = (o: Partial<TrendSeriesInput> & Pick<TrendSeriesInput, 'metric' | 'bucket'>): TrendSeriesInput =>
  ({ days: null, fromDate: null, toDate: null, byMuscle: null, ...o })
const ok = (r: TrendSeriesResult) => { if ('error' in r) throw new Error(r.error); return r }
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(from, i))

interface Person {
  metrics: Array<{ date: string; weightKg?: number; hrvMs?: number; restingHeartRate?: number; steps?: number; proteinG?: number }>
  sleep: Array<Record<string, unknown>>
  derived: Array<Record<string, unknown>>
  food: Array<{ date: string; calories: number; proteinG: number; carbsG: number; fatG: number }>
  sessions: Array<{ startedAt: Date; exercises: Array<{ volume: number | null }> }>
  tonnage: Array<{ muscle: string; weekStart: string; tonnageKg: number }>
}
const empty = (): Person => ({ metrics: [], sleep: [], derived: [], food: [], sessions: [], tonnage: [] })
const calls: Array<{ method: string; userId: string }> = []

function fakeRepo(people: Record<string, Person>): WorkoutRepository {
  const within = (d: string, from: string, to: string) => d >= from && d <= to
  const of = (u: string) => people[u] ?? empty()
  const spy = <A extends unknown[], R>(method: string, fn: (u: string, ...a: A) => R) => async (u: string, ...a: A) => { calls.push({ method, userId: u }); return fn(u, ...a) }
  return {
    listBodyMetrics: spy('listBodyMetrics', (u, from: string, to: string) => of(u).metrics.filter(m => within(m.date, from, to))),
    listActivityLogs: spy('listActivityLogs', () => []),
    listSleepSessions: spy('listSleepSessions', (u, from: string, to: string) => of(u).sleep.filter(s => within(s.date as string, from, to))),
    getOuraDailyDerived: spy('getOuraDailyDerived', (u, from: string, to: string) => of(u).derived.filter(d => within(d.day as string, from, to))),
    listFoodLogsSummary: spy('listFoodLogsSummary', (u, from: string, to: string) => of(u).food.filter(f => within(f.date, from, to))),
    listMealLoggingStatusesRange: spy('listMealLoggingStatusesRange', () => []),
    listPlanMealAnswersRange: spy('listPlanMealAnswersRange', () => []),
    getWorkoutSessionsFrom: spy('getWorkoutSessionsFrom', (u, from: Date) => of(u).sessions.filter(s => s.startedAt >= from)),
    getMuscleTonnageByWeek: spy('getMuscleTonnageByWeek', (u, from: string, to: string) => of(u).tonnage.filter(t => within(t.weekStart, from, to))),
  } as unknown as WorkoutRepository
}
const read = (people: Record<string, Person>, i: TrendSeriesInput, tz = BNE, today = TODAY, user = ME) => trendSeries(fakeRepo(people), user, tz, today, i)

/** A night that wakes on `date`: 23:00 the evening before to 07:00, in `tz`. */
const night = (date: string, hours: number, tz = BNE, extra: Record<string, unknown> = {}) => {
  const wake = dateStrMidnightInTz(date, tz).getTime() + 7 * 3_600_000
  return { id: `s-${date}`, userId: ME, date, sleepStart: new Date(wake - hours * 3_600_000), sleepEnd: new Date(wake), durationHours: hours, efficiency: 90, createdAt: new Date(wake), ...extra }
}
const noon = (day: string, tz: string) => new Date(dateStrMidnightInTz(day, tz).getTime() + 12 * 3_600_000)

beforeEach(() => { calls.length = 0; balances.clear(); balanceCalls.length = 0 })

describe('buckets', () => {
  it('start on the local Monday, across a month end and New Year', () => {
    expect(bucketStarts('2026-11-27', '2026-12-09', 'week')).toEqual(['2026-11-23', '2026-11-30', '2026-12-07'])
    expect(bucketStarts('2026-12-28', '2027-01-06', 'week')).toEqual(['2026-12-28', '2027-01-04'])
    expect(bucketStarts('2026-11-15', '2027-01-06', 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01'])
    expect(bucketStart('2027-01-03', 'week')).toBe('2026-12-28')
    expect(bucketStarts('2026-12-07', '2026-12-09', 'day')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
  })
})

describe('weekly average weight', () => {
  // 2026-11-09 .. 2026-12-09 falling 0.1 kg a day, with the whole week of 16 Nov missing.
  const weights = days('2026-11-09', 31).map((date, i) => ({ date, weightKg: Number((80 - 0.1 * i).toFixed(1)) })).filter(m => m.date < '2026-11-16' || m.date > '2026-11-22')
  const mine = { ...empty(), metrics: weights }

  it('averages each Monday-to-Sunday week, null where nothing was weighed, partial for the current week', async () => {
    const out = ok(await read({ [ME]: mine }, input({ metric: 'weight', bucket: 'week', fromDate: '2026-11-09' })))
    expect(out).toMatchObject({ metric: 'weight', unit: 'kg', bucket: 'week' })
    expect(out.rows).toEqual([
      { date: '2026-11-09', avgWeightKg: 79.7, daysWithData: 7, partial: false },
      { date: '2026-11-16', avgWeightKg: null, daysWithData: 0, partial: false },
      { date: '2026-11-23', avgWeightKg: 78.3, daysWithData: 7, partial: false },
      { date: '2026-11-30', avgWeightKg: 77.6, daysWithData: 7, partial: false },
      { date: '2026-12-07', avgWeightKg: 77.1, daysWithData: 3, partial: true },
    ])
    expect(out.note).toMatch(/in progress/)
  })

  it('starts the first week whole, though the range began mid-week', async () => {
    const out = ok(await read({ [ME]: mine }, input({ metric: 'weight', bucket: 'week', fromDate: '2026-11-12', toDate: '2026-11-15' })))
    expect(out.rows.map(r => r.date)).toEqual(['2026-11-09'])
  })

  it('is a daily reading at bucket day, and a monthly mean at bucket month, with the month in `period`', async () => {
    const day = ok(await read({ [ME]: mine }, input({ metric: 'weight', bucket: 'day', days: 3 })))
    expect(day.rows.map(r => [r.date, r.avgWeightKg])).toEqual([['2026-12-07', 77.2], ['2026-12-08', 77.1], ['2026-12-09', 77]])
    const month = ok(await read({ [ME]: mine }, input({ metric: 'weight', bucket: 'month', days: 39 })))
    expect(month.rows.map(r => [r.date, r.period, r.partial])).toEqual([['2026-11-01', '2026-11', false], ['2026-12-01', '2026-12', true]])
  })

  it('never returns another person\'s weights', async () => {
    const theirs = { ...empty(), metrics: days('2026-11-09', 31).map(date => ({ date, weightKg: 123.4 })) }
    const out = ok(await read({ [ME]: mine, [OTHER]: theirs }, input({ metric: 'weight', bucket: 'week', days: 28 })))
    expect(JSON.stringify(out)).not.toContain('123.4')
    expect(calls.length).toBeGreaterThan(0)
    expect(new Set(calls.map(c => c.userId))).toEqual(new Set([ME]))
  })
})

describe('the other averages', () => {
  const dayList = days('2026-11-30', 10) // Mon 30 Nov .. Wed 9 Dec
  const person: Person = {
    ...empty(),
    metrics: dayList.map((date, i) => ({ date, hrvMs: 40 + i, restingHeartRate: 50 + (i % 3) })),
    sleep: dayList.map((date, i) => night(date, 6 + (i % 4) * 0.5)),
    derived: dayList.map((date, i) => ({ day: date, readinessScore: 60 + i, readinessSource: 'ble-derived', modelVersions: { readiness: READINESS_MODEL_VERSION } })),
  }

  it('HRV and resting heart rate: the mean of the days that have a value', async () => {
    const hrv = ok(await read({ [ME]: person }, input({ metric: 'hrv', bucket: 'week', fromDate: '2026-11-30' })))
    expect(hrv.rows).toEqual([
      { date: '2026-11-30', avgHrvMs: 43, daysWithData: 7, partial: false },
      { date: '2026-12-07', avgHrvMs: 48, daysWithData: 3, partial: true },
    ])
    const rhr = ok(await read({ [ME]: person }, input({ metric: 'resting_hr', bucket: 'week', fromDate: '2026-11-30' })))
    expect(rhr.rows[0]).toMatchObject({ avgRestingHrBpm: 50.9, daysWithData: 7 })
    expect(rhr.unit).toBe('bpm')
  })

  it('readiness is the current-scale score the Coach already reads', async () => {
    const out = ok(await read({ [ME]: person }, input({ metric: 'readiness', bucket: 'week', fromDate: '2026-11-30' })))
    expect(out.rows[0]).toMatchObject({ avgReadiness: 63, daysWithData: 7 })
  })

  it('sleep duration equals the Health overview\'s average of the same nights, and leaves a night marked partial out', async () => {
    const wake = dayList.slice(0, 7)
    const nights = wake.map((date, i) => night(date, 6 + (i % 4) * 0.5))
    const out = ok(await read({ [ME]: person }, input({ metric: 'sleep_duration', bucket: 'week', fromDate: '2026-11-30' })))
    const screen = sleepAverages(nights.map(n => ({ date: n.date, durationHours: n.durationHours, efficiency: n.efficiency, sleepStart: n.sleepStart.toISOString(), lowestHeartRate: null, respiratoryRate: null })))
    expect(out.rows[0].avgSleepHours).toBe(Math.round((screen?.durationHours as number) * 10) / 10)
    expect(out.unit).toBe('h')

    const marked = { ...person, sleep: person.sleep.map(s => s.date === '2026-12-01' ? { ...s, partialNightAt: new Date('2026-12-02T00:00:00Z') } : s) }
    const without = ok(await read({ [ME]: marked }, input({ metric: 'sleep_duration', bucket: 'week', fromDate: '2026-11-30' })))
    expect(without.rows[0].daysWithData).toBe(6)
  })
})

describe('weekly totals', () => {
  // Sessions at local midday, and one at 23:30 on the Sunday: its UTC date is not its local day in either zone.
  const sessionsIn = (tz: string): Person['sessions'] => [
    { startedAt: noon('2026-11-30', tz), exercises: [{ volume: 1000.4 }, { volume: 250 }] },
    { startedAt: noon('2026-12-06', tz), exercises: [{ volume: 2000 }] },
    { startedAt: new Date(dateStrMidnightInTz('2026-12-06', tz).getTime() + 23.5 * 3_600_000), exercises: [{ volume: 100 }] },
    { startedAt: noon('2026-12-07', tz), exercises: [{ volume: 500 }, { volume: null }] },
    { startedAt: noon('2026-12-08', tz), exercises: [] },
  ]

  for (const tz of [BNE, LAX]) {
    it(`training volume sums the sessions of each local week (${tz})`, async () => {
      const out = ok(await read({ [ME]: { ...empty(), sessions: sessionsIn(tz) } }, input({ metric: 'training_volume', bucket: 'week', fromDate: '2026-11-23' }), tz))
      expect(out.rows).toEqual([
        { date: '2026-11-23', totalVolumeKg: null, daysWithData: 0, partial: false },
        { date: '2026-11-30', totalVolumeKg: 3350, daysWithData: 2, partial: false },
        { date: '2026-12-07', totalVolumeKg: 500, daysWithData: 1, partial: true },
      ])
    })
  }

  it('matches what the weekly digest and the month comparison add up', async () => {
    const { summarizePeriod } = await import('../period-comparison')
    const sessions = sessionsIn(BNE).map(s => ({ ...s, exercises: s.exercises.map(e => ({ ...e, sets: [] })) })) as never[]
    const lo = dateStrMidnightInTz('2026-11-30', BNE), hi = dateStrMidnightInTz('2026-12-07', BNE)
    const sum = (sessionsIn(BNE).filter(s => s.startedAt >= lo && s.startedAt < hi && s.exercises.length > 0))
      .reduce((a, s) => a + s.exercises.reduce((e, x) => e + (x.volume ?? 0), 0), 0)
    expect(summarizePeriod(sessions, lo, hi).totalVolumeKg).toBe(Math.round(sum)) // the digest's `Math.round(sumVol(week))`
    const out = ok(await read({ [ME]: { ...empty(), sessions: sessionsIn(BNE) } }, input({ metric: 'training_volume', bucket: 'week', fromDate: '2026-11-30' })))
    expect(out.rows[0].totalVolumeKg).toBe(summarizePeriod(sessions, lo, hi).totalVolumeKg)
  })

  it('splits a week\'s volume by muscle group, one row per muscle per week, null where untrained', async () => {
    const tonnage = [
      { muscle: 'chest', weekStart: '2026-11-30', tonnageKg: 1200.4 }, { muscle: 'back', weekStart: '2026-11-30', tonnageKg: 800 },
      { muscle: 'chest', weekStart: '2026-12-07', tonnageKg: 300 },
    ]
    const out = ok(await read({ [ME]: { ...empty(), tonnage } }, input({ metric: 'training_volume', bucket: 'week', fromDate: '2026-11-30', byMuscle: true })))
    expect(out.rows.map(r => [r.date, r.muscleName, r.totalVolumeKg])).toEqual([
      ['2026-11-30', 'back', 800], ['2026-11-30', 'chest', 1200], ['2026-12-07', 'back', null], ['2026-12-07', 'chest', 300],
    ])
  })

  it('steps are a total of the days that have a count, across New Year', async () => {
    const steps = days('2026-12-21', 17).map(date => ({ date, steps: 10_000 }))
    const w = ok(await read({ [ME]: { ...empty(), metrics: steps } }, input({ metric: 'steps', bucket: 'week', days: 17 }), BNE, '2027-01-06'))
    expect(w.rows).toEqual([
      { date: '2026-12-21', totalSteps: 70_000, daysWithData: 7, partial: false },
      { date: '2026-12-28', totalSteps: 70_000, daysWithData: 7, partial: false },
      { date: '2027-01-04', totalSteps: 30_000, daysWithData: 3, partial: true },
    ])
    const m = ok(await read({ [ME]: { ...empty(), metrics: steps } }, input({ metric: 'steps', bucket: 'month', days: 17 }), BNE, '2027-01-06'))
    expect(m.rows.map(r => [r.period, r.totalSteps, r.daysWithData])).toEqual([['2026-12', 110_000, 11], ['2027-01', 60_000, 6]])
  })
})

describe('food', () => {
  const food = days('2026-11-30', 10).map((date, i) => ({ date, calories: 2000 + i * 10, proteinG: 150 + i, carbsG: 200, fatG: 60 }))
  const person: Person = { ...empty(), food: food.filter(f => f.date !== '2026-12-03') }

  it('calories eaten: a week\'s total of the days that have food, the way the weekly summary counts a day', async () => {
    const { countedNutritionByDay } = await import('@/lib/health/counted-nutrition')
    const repo = fakeRepo({ [ME]: person })
    const counted = await countedNutritionByDay(repo, ME, '2026-11-30', '2026-12-06')
    const out = ok(await trendSeries(repo, ME, BNE, TODAY, input({ metric: 'calories_eaten', bucket: 'week', fromDate: '2026-11-30' })))
    const total = [...counted.values()].reduce((a, d) => a + d.calories, 0)
    expect(out.rows[0]).toMatchObject({ date: '2026-11-30', totalEatenKcal: total, daysWithData: 6, partial: false })
    expect(out.rows[0].totalEatenKcal).toBe(2000 + 2010 + 2020 + 2040 + 2050 + 2060)
  })

  it('protein share is the app\'s own macro split (macroShares), averaged over the days logged', async () => {
    const day = ok(await read({ [ME]: person }, input({ metric: 'protein_share', bucket: 'day', fromDate: '2026-11-30', toDate: '2026-12-01' })))
    expect(day.rows.map(r => r.proteinSharePct)).toEqual([
      Number((macroShares({ proteinG: 150, carbsG: 200, fatG: 60 }).protein * 100).toFixed(1)),
      Number((macroShares({ proteinG: 151, carbsG: 200, fatG: 60 }).protein * 100).toFixed(1)),
    ])
    expect(day.unit).toBe('%')
    const week = ok(await read({ [ME]: person }, input({ metric: 'protein_share', bucket: 'week', fromDate: '2026-11-30' })))
    const shares = person.food.filter(f => f.date <= '2026-12-06').map(f => macroShares(f).protein * 100)
    expect(week.rows[0].proteinSharePct).toBe(Number((shares.reduce((a, b) => a + b, 0) / shares.length).toFixed(1)))
  })

  it('protein falls back to an imported day when nothing was logged, as the Nutrition card does', async () => {
    const withImport = { ...person, metrics: [{ date: '2026-12-03', proteinG: 90 }] }
    const out = ok(await read({ [ME]: withImport }, input({ metric: 'protein', bucket: 'day', fromDate: '2026-12-02', toDate: '2026-12-04' })))
    expect(out.rows.map(r => r.avgProteinG)).toEqual([152, 90, 154])
  })
})

describe('calories in against out', () => {
  it('one row per day with both figures from the balance every screen shows; a day it cannot be worked out is null', async () => {
    for (const d of days('2026-12-03', 7)) balances.set(d, { intakeKcal: 2000.4 + Number(d.slice(-2)), expenditureKcal: 2500.6 })
    balances.delete('2026-12-05')
    const out = ok(await read({ [ME]: empty() }, input({ metric: 'eaten_vs_burned', bucket: 'day', fromDate: '2026-12-03', toDate: '2026-12-09' })))
    expect(out.rows.map(r => [r.date, r.eatenKcal, r.burnedKcal, r.daysWithData])).toEqual([
      ['2026-12-03', 2003, 2501, 1], ['2026-12-04', 2004, 2501, 1], ['2026-12-05', null, null, 0], ['2026-12-06', 2006, 2501, 1],
      ['2026-12-07', 2007, 2501, 1], ['2026-12-08', 2008, 2501, 1], ['2026-12-09', 2009, 2501, 1],
    ])
    expect(out.rows[6].partial).toBe(true)
    expect(balanceCalls.length).toBe(7) // one balance per day, no more
  })

  it('calories burned alone', async () => {
    balances.set('2026-12-08', { intakeKcal: 1, expenditureKcal: 2400 })
    const out = ok(await read({ [ME]: empty() }, input({ metric: 'calories_burned', bucket: 'day', fromDate: '2026-12-08', toDate: '2026-12-08' })))
    expect(out.rows).toEqual([{ date: '2026-12-08', burnedKcal: 2400, daysWithData: 1, partial: false }])
  })
})

describe('bad input is an error the model reads, never a throw', () => {
  const bad = async (i: Partial<TrendSeriesInput> & Pick<TrendSeriesInput, 'metric' | 'bucket'>) => {
    const r = await read({ [ME]: empty() }, input(i))
    expect(r).toHaveProperty('error')
    return (r as { error: string }).error
  }
  it('a date that is not a day, a range the wrong way round, one that ends after today', async () => {
    expect(await bad({ metric: 'weight', bucket: 'day', fromDate: '2026-02-31' })).toMatch(/real days/)
    expect(await bad({ metric: 'weight', bucket: 'day', fromDate: '2026-12-05', toDate: 'soon' })).toMatch(/real days/)
    expect(await bad({ metric: 'weight', bucket: 'day', fromDate: '2026-12-05', toDate: '2026-12-01' })).toMatch(/after toDate/)
    expect(await bad({ metric: 'weight', bucket: 'day', fromDate: '2026-12-05', toDate: '2026-12-31' })).toMatch(/after today/)
    expect(await bad({ metric: 'weight', bucket: 'day', toDate: '2026-12-01' })).toMatch(/needs fromDate/)
  })
  it('accepts a date with slashes', async () => {
    const r = ok(await read({ [ME]: empty() }, input({ metric: 'weight', bucket: 'week', fromDate: '2026/12/01', toDate: '2026/12/08' })))
    expect(r.rows.map(x => x.date)).toEqual(['2026-11-30', '2026-12-07'])
  })
  it('caps a range at 180 days, by days or by dates', async () => {
    expect(trendSeriesInput().safeParse(input({ metric: 'weight', bucket: 'week', days: MAX_TREND_DAYS })).success).toBe(true)
    expect(trendSeriesInput().safeParse(input({ metric: 'weight', bucket: 'week', days: MAX_TREND_DAYS + 1 })).success).toBe(false)
    expect(trendSeriesInput().safeParse(input({ metric: 'weight', bucket: 'week', days: 0 })).success).toBe(false)
    expect(await bad({ metric: 'weight', bucket: 'week', fromDate: '2026-06-01', toDate: '2026-12-09' })).toMatch(/192 days.*at most 180/)
    const edge = ok(await read({ [ME]: empty() }, input({ metric: 'weight', bucket: 'day', days: 180 })))
    expect(edge.rows).toHaveLength(180)
  })
  it('burned and in-against-out are one day at a time, 14 days at most', async () => {
    expect(await bad({ metric: 'eaten_vs_burned', bucket: 'week' })).toMatch(/one day at a time/)
    expect(await bad({ metric: 'calories_burned', bucket: 'day', days: 15 })).toMatch(/at most 14/)
    expect(balanceCalls).toHaveLength(0)
  })
  it('a split by muscle is for weekly volume only', async () => {
    expect(await bad({ metric: 'weight', bucket: 'week', byMuscle: true })).toMatch(/training_volume/)
    expect(await bad({ metric: 'training_volume', bucket: 'month', byMuscle: true })).toMatch(/bucket "week"/)
  })
  it('a split by muscle reads 12 weeks at most, one row per muscle per week', async () => {
    expect(await bad({ metric: 'training_volume', bucket: 'week', byMuscle: true, days: 85 })).toMatch(/at most 84/)
    ok(await read({ [ME]: empty() }, input({ metric: 'training_volume', bucket: 'week', byMuscle: true, days: 84 })))
  })
  it('the schema refuses a metric or bucket that does not exist, and the nutrition scope\'s list leaves training out', () => {
    expect(trendSeriesInput().safeParse(input({ metric: 'bench' as never, bucket: 'week' })).success).toBe(false)
    expect(trendSeriesInput().safeParse(input({ metric: 'weight', bucket: 'year' as never })).success).toBe(false)
    expect(trendSeriesInput(NUTRITION_TREND_METRICS).safeParse(input({ metric: 'weight', bucket: 'week' })).success).toBe(false)
    expect(trendSeriesInput(NUTRITION_TREND_METRICS).safeParse(input({ metric: 'protein', bucket: 'week' })).success).toBe(true)
    expect(TREND_METRICS.filter(m => !(NUTRITION_TREND_METRICS as readonly string[]).includes(m))).toEqual(
      ['weight', 'sleep_duration', 'hrv', 'resting_hr', 'readiness', 'training_volume', 'steps'])
  })
})

describe('how many reads a call makes (the worst case, 180 days)', () => {
  const reads = async (metric: TrendSeriesInput['metric'], bucket: TrendSeriesInput['bucket'], extra: Partial<TrendSeriesInput> = {}) => {
    calls.length = 0
    ok(await read({ [ME]: empty() }, input({ metric, bucket, days: 180, ...extra })))
    return calls.length
  }
  it('one to four repository reads for every metric but the two that need the energy balance', async () => {
    expect(await reads('weight', 'day')).toBe(1)
    expect(await reads('hrv', 'week')).toBe(1)
    expect(await reads('resting_hr', 'month')).toBe(1)
    expect(await reads('sleep_duration', 'week')).toBe(1)
    expect(await reads('readiness', 'week')).toBe(1)
    expect(await reads('steps', 'week')).toBe(2)
    expect(await reads('training_volume', 'week')).toBe(1)
    expect(await reads('training_volume', 'week', { byMuscle: true, days: 84 })).toBe(1)
    expect(await reads('calories_eaten', 'week')).toBe(3)
    expect(await reads('protein_share', 'week')).toBe(4)
    expect(await reads('protein', 'week')).toBe(5)
  })
  it('burned and in-against-out make one energy balance per day, 14 at most', async () => {
    ok(await read({ [ME]: empty() }, input({ metric: 'eaten_vs_burned', bucket: 'day', days: 14 })))
    expect(balanceCalls).toHaveLength(14)
  })
  it('a call returns one row per day at most, so 180 rows', async () => {
    const out = ok(await read({ [ME]: empty() }, input({ metric: 'weight', bucket: 'day', days: 180 })))
    expect(out.rows).toHaveLength(180)
    expect(JSON.stringify(out).length).toBeLessThan(20_000)
  })
})
