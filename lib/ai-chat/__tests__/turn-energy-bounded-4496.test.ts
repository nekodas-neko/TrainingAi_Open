// #4496. One energy balance per date per turn, a cap on the balances a turn may start, and one
// in-flight bound across every call of the turn. Made-up numbers; the balance is a stub, no model or
// database is touched.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const balance = vi.hoisted(() => ({ compute: vi.fn() }))
vi.mock('@/lib/health/energy-balance-service', () => ({ computeEnergyBalance: balance.compute }))
vi.mock('@trainingai/shared/logger', async orig => ({ ...(await orig<Record<string, unknown>>()), errorLog: vi.fn() }))

import { buildChatTools } from '../tools'
import { createTurnEnergy, ENERGY_BALANCES_PER_TURN, ENERGY_IN_FLIGHT } from '../turn-energy'
import { errorLog } from '@trainingai/shared/logger'

const TODAY = '2026-12-09'
const TZ = 'Australia/Brisbane'
const dayN = (n: number) => shiftDateStr(TODAY, -n)
const num = (date: string) => Number(date.slice(-2)) + Number(date.slice(5, 7)) * 31
const whole = (date: string) => ({
  balance: { intakeKcal: 1000 + num(date), budgetKcal: 2200, remainingKcal: 500, expenditureKcal: 2000 + num(date), restingBaseKcal: 1700, activeKcal: 300, netKcal: -400, targetNetKcal: -500, projectedWeeklyKg: -0.4, zoneLabel: 'on track' },
  macroTargets: null, target: { recommendedKcal: 2100 }, goal: null, maintenance: null, activeBreakdown: null, missingProfileFields: [],
})
const repo = {
  listFoodLogs: async () => [{ calories: 500, proteinG: 30, carbsG: 50, fatG: 10, mealTypeId: 'm1', foodItem: { name: 'Rice' } }],
  getNutritionTargets: async () => null,
} as unknown as WorkoutRepository

type Exec = { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }
function turn() {
  const t = buildChatTools(repo, 'u1', TZ, TODAY) as unknown as Record<string, Exec>
  return (name: string, input: unknown) => t[name].execute(input, { toolCallId: 'x', messages: [] })
}
const trend = (call: ReturnType<typeof turn>, days: number, metric = 'eaten_vs_burned') =>
  call('getTrendSeries', { metric, bucket: 'day', days, fromDate: null, toDate: null, byMuscle: null })
const datesOf = (n: number) => Array.from({ length: n }, (_, i) => dayN(i))

beforeEach(() => {
  balance.compute.mockReset()
  balance.compute.mockImplementation(async (_r, _u, _tz, date: string) => whole(date))
})

describe('one balance per date per turn', () => {
  it('computes each date once when the trend, the day reads and the energy reads ask for the same 14 days', async () => {
    const call = turn()
    const dates = datesOf(14)
    await Promise.all([
      trend(call, 14),
      ...dates.map(d => call('getNutritionDay', { date: d })),
      ...dates.map(d => call('getEnergyBalance', { date: d })),
    ])
    expect(balance.compute).toHaveBeenCalledTimes(14)
    expect(new Set(balance.compute.mock.calls.map(c => c[3])).size).toBe(14)
  })

  it('serves a trend from days the food tools read an earlier step', async () => {
    const call = turn()
    await call('getEnergyBalance', { date: TODAY })
    await trend(call, 3)
    expect(balance.compute).toHaveBeenCalledTimes(3)
  })
})

describe('the cap on balances a turn may start', () => {
  it('refuses the call that would pass the cap, whole, and says how many days remain', async () => {
    const call = turn()
    // Four different 14-day windows are 56 distinct dates: the cap is 60.
    const wide = (from: number) => call('getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: null, fromDate: dayN(from + 13), toDate: dayN(from), byMuscle: null })
    for (const from of [0, 14, 28, 42]) expect(await wide(from)).toHaveProperty('rows')
    expect(balance.compute).toHaveBeenCalledTimes(56)
    const refused = await wide(56)
    expect(refused).not.toHaveProperty('rows')
    expect(String(refused.error)).toContain(`${ENERGY_BALANCES_PER_TURN - 56} left`)
    expect(String(refused.error)).toMatch(/needs 14 not read yet/)
    expect(balance.compute).toHaveBeenCalledTimes(56) // refused before any day was read
    // A memo hit costs nothing: the first window again still answers.
    expect(await wide(0)).toHaveProperty('rows')
    // Four days fit in what remains; the day tools say the same in words when it is gone.
    expect(await trend(call, 4, 'calories_burned')).toHaveProperty('rows') // all already read: free
    const one = await call('getEnergyBalance', { date: dayN(60) })
    expect(one).toHaveProperty('available', true) // 57th of 60
    for (let n = 61; n < 64; n++) await call('getEnergyBalance', { date: dayN(n) })
    const last = await call('getEnergyBalance', { date: dayN(64) })
    expect(last.error).toMatch(/0 left/)
    const day = await call('getNutritionDay', { date: dayN(65) })
    expect(String(day.error)).toMatch(/0 left/)
    expect(day.loggedKcal).toBe(500)
    expect(day).not.toHaveProperty('eatenKcal')
  })
})

describe('a failed read', () => {
  it('is not served from the memo on the next step and is never a number', async () => {
    balance.compute.mockImplementationOnce(async () => { throw new Error('connection reset') })
    const call = turn()
    const first = await trend(call, 3)
    expect(first).toEqual({ error: 'Could not read that series just now.' })
    expect(await call('getEnergyBalance', { date: dayN(0) })).toHaveProperty('available', true)
    const again = await trend(call, 3)
    expect(again).toHaveProperty('rows')
  })
})

describe('the in-flight bound', () => {
  it('never runs more than the bound at once, however many calls share the step', async () => {
    let running = 0, peak = 0
    balance.compute.mockImplementation(async (_r, _u, _tz, date: string) => {
      running++; peak = Math.max(peak, running)
      await new Promise(r => setTimeout(r, 5))
      running--
      return whole(date)
    })
    const call = turn()
    await Promise.all([
      call('getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: null, fromDate: dayN(13), toDate: dayN(0), byMuscle: null }),
      call('getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: null, fromDate: dayN(27), toDate: dayN(14), byMuscle: null }),
    ])
    expect(balance.compute).toHaveBeenCalledTimes(28)
    expect(peak).toBeLessThanOrEqual(ENERGY_IN_FLIGHT)
    expect(peak).toBe(ENERGY_IN_FLIGHT)
  })
})

describe('the in-flight bound under any interleaving', () => {
  // Timers hide the gap between a balance finishing and a waiting one taking its slot; microtask
  // hops do not. Callers arrive and balances finish after a seeded number of hops each.
  it('never passes the bound when callers arrive as balances finish', async () => {
    const hop = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve() }
    let worst = 0
    for (let seed = 1; seed <= 200; seed++) {
      let x = seed
      const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n }
      let running = 0, peak = 0
      balance.compute.mockImplementation(async (_r, _u, _tz, date: string) => {
        running++; peak = Math.max(peak, running)
        await hop(rnd(6))
        running--
        return whole(date)
      })
      const energy = createTurnEnergy(repo, 'u1', TZ, { cap: 1000, inFlight: 4 })
      await Promise.all(Array.from({ length: 40 }, async (_, i) => { await hop(rnd(12)); await energy.energyFor(dayN(i)) }))
      worst = Math.max(worst, peak)
    }
    expect(worst).toBe(4)
  })

  it('a balance that fails gives its slot to the next one waiting', async () => {
    balance.compute.mockImplementation(async (_r, _u, _tz, date: string) => {
      await Promise.resolve()
      if (date === dayN(1)) throw new Error('connection reset')
      return whole(date)
    })
    const energy = createTurnEnergy(repo, 'u1', TZ, { cap: 100, inFlight: 1 })
    const settled = await Promise.allSettled([0, 1, 2, 3].map(n => energy.energyFor(dayN(n))))
    expect(settled.map(r => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
  })
})

describe('while every read is failing', () => {
  it('a 14-day trend stops after its first few days and each failed read is logged once', async () => {
    balance.compute.mockImplementation(async () => { throw new Error('connection reset') })
    vi.mocked(errorLog).mockClear()
    const call = turn()
    expect(await trend(call, 14)).toEqual({ error: 'Could not read that series just now.' })
    expect(balance.compute).toHaveBeenCalledTimes(ENERGY_IN_FLIGHT)
    expect(vi.mocked(errorLog)).toHaveBeenCalledTimes(ENERGY_IN_FLIGHT)
  })

  it('failed reads do not use up the allowance: the turn can still read once reads work again', async () => {
    balance.compute.mockImplementation(async () => { throw new Error('connection reset') })
    const call = turn()
    for (let i = 0; i < 20; i++) expect(await trend(call, 14)).toHaveProperty('error')
    balance.compute.mockImplementation(async (_r, _u, _tz, date: string) => whole(date))
    const wide = (from: number) => call('getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: null, fromDate: dayN(from + 13), toDate: dayN(from), byMuscle: null })
    for (const from of [0, 14, 28, 42]) expect(await wide(from)).toHaveProperty('rows')
    const refused = await wide(56)
    expect(String(refused.error)).toContain(`${ENERGY_BALANCES_PER_TURN - 56} left`)
  })
})

describe('the cap sentence', () => {
  it('does not suggest asking for fewer days when none are left', async () => {
    const energy = createTurnEnergy(repo, 'u1', TZ, { cap: 2 })
    await energy.energyFor(dayN(0))
    expect(energy.capMessage([dayN(1), dayN(2)])).toMatch(/has 1 left; that needs 2 not read yet this turn\. Ask for fewer days, or answer from the days already read\./)
    await energy.energyFor(dayN(1))
    const none = energy.capMessage([dayN(2)])
    expect(none).toMatch(/has 0 left/)
    expect(none).not.toMatch(/fewer days/)
    await expect(energy.energyFor(dayN(2))).rejects.toThrow(/0 left.*Answer from the days already read\./)
  })
})

describe('the allowance used up by another call while a trend is part-way', () => {
  it('answers the cap sentence with what the series still needs, never a partial series', async () => {
    const energy = createTurnEnergy(repo, 'u1', TZ, { cap: 10 })
    const { trendSeries } = await import('../trend-series')
    const ask = (from: number, to: number) => trendSeries(repo, 'u1', TZ, TODAY, { metric: 'calories_burned', bucket: 'day', days: null, fromDate: dayN(from), toDate: dayN(to), byMuscle: null } as never, energy)
    // Eight days fit in ten; four other days asked at the same moment take room its second group needed:
    // two of that group's four days start, two are refused.
    const [wide, other] = await Promise.all([ask(7, 0), ask(23, 20)])
    expect(other).toHaveProperty('rows')
    expect(wide).not.toHaveProperty('rows')
    expect(String((wide as { error: string }).error)).toMatch(/has 0 left; that needs 2 not read yet this turn/)
    // The days it did read are kept: asking for them alone costs nothing more.
    const calls = balance.compute.mock.calls.length
    expect(await ask(7, 4)).toHaveProperty('rows')
    expect(balance.compute.mock.calls.length).toBe(calls)
  })
})

describe('every figure is the same with and without the shared memo', () => {
  it('returns byte-identical results for 20 questions', async () => {
    const MONTH_END = '2026-11-30'
    const questions: Array<[string, unknown]> = [
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: 14, fromDate: null, toDate: null, byMuscle: null }],
      ['getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: 7, fromDate: null, toDate: null, byMuscle: null }],
      ['getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: null, fromDate: '2026-11-25', toDate: '2026-12-03', byMuscle: null }],
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: null, fromDate: '2026-11-28', toDate: '2026-12-02', byMuscle: null }],
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'week', days: 14, fromDate: null, toDate: null, byMuscle: null }],
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: 3, fromDate: null, toDate: null, byMuscle: null }],
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: null, fromDate: '2026-12-04', toDate: '2026-12-04', byMuscle: null }],
      ['getTrendSeries', { metric: 'eaten_vs_burned', bucket: 'day', days: null, fromDate: '2026-12-08', toDate: '2026-12-03', byMuscle: null }],
      ['getNutritionDay', { date: null }],
      ['getNutritionDay', { date: MONTH_END }],
      ['getNutritionDay', { date: '2026-12-01' }],
      ['getNutritionDay', { date: '2026-12-05' }], // the day with a failed read
      ['getEnergyBalance', { date: null }],
      ['getEnergyBalance', { date: MONTH_END }],
      ['getEnergyBalance', { date: '2026-12-01' }],
      ['getEnergyBalance', { date: '2026-12-05' }],
      ['getEnergyBalance', { date: '2026-12-06' }], // a day with no food: no balance
      ['getEnergyBalance', { date: '2026-11-29' }],
      ['getNutritionDay', { date: '2026-12-06' }],
      ['getTrendSeries', { metric: 'calories_burned', bucket: 'day', days: 14, fromDate: null, toDate: null, byMuscle: null }],
    ]
    expect(questions).toHaveLength(20)
    balance.compute.mockImplementation(async (_r, _u, _tz, date: string, onFail: (r: string) => void) => {
      if (date === '2026-12-05') { onFail('meal estimates'); return whole(date) }
      if (date === '2026-12-06') return { ...whole(date), balance: null }
      return whole(date)
    })
    const shared = turn()
    const together: unknown[] = []
    for (const [name, input] of questions) together.push(await shared(name, input))
    const alone: unknown[] = []
    for (const [name, input] of questions) alone.push(await turn()(name, input)) // a fresh turn each: nothing shared
    expect(JSON.stringify(together)).toBe(JSON.stringify(alone))
    // The shared turn read each date once; the unshared ones read the same dates again and again.
    const sharedReads = new Set(balance.compute.mock.calls.map(c => c[3]))
    expect(sharedReads.size).toBeLessThan(balance.compute.mock.calls.length)
  })
})
