// #4304 / #4305 / #4306: which fitness test sets the plan's max HR, which Cooper rows count as full
// tests, and the plan's week and hard-run clocks. Names, dates and numbers are made up.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolveSnapshot, assembleInputs, hardRunEnd } from '../assemble-plan-context'
import { weekIndexSince } from '../week-index'
import { zoneMaxFromTests, isFullCooperTest } from '../../health/hr-zones'
import { targetsForRunType } from '../hr-targets'
import { dateStrMidnightInTz, shiftDateStr } from '../../date-utils'

const TZ = 'Australia/Sydney'
const NOW = new Date('2026-12-05T02:00:00Z') // 13:00 local, midday
const day = (n: number) => shiftDateStr('2026-12-05', -n)

afterEach(() => vi.useRealTimers())

type T = { id: string; userId: string; testType: string; date: string; maxHr?: number; vo2maxEst?: number; durationSec?: number }
const t = (o: Partial<T> & { testType: string; date: string }): T => ({ id: o.date + o.testType, userId: 'u', ...o })
const repoWith = (tests: T[]) => ({
  getUserById: async () => ({ dateOfBirth: '1993-01-01' }),
  listBodyMetrics: async () => [],
  listSleepSessions: async () => [],
  // newest first, like the adapter
  listFitnessTests: async (_u: string, from: string, to: string) =>
    tests.filter(x => x.date >= from && x.date <= to).sort((a, b) => b.date.localeCompare(a.date)),
}) as never

describe('#4304 resolveSnapshot picks', () => {
  const owner = [
    t({ testType: 'cooper12', date: day(82), maxHr: 175, vo2maxEst: 44, durationSec: 720 }),
    t({ testType: '6mwt', date: day(140), maxHr: 120, vo2maxEst: 38, durationSec: 360 }),
    t({ testType: 'resting_hrr', date: day(141), maxHr: 110 }),
  ]
  it('owner shape: the max HR is the zones\' Cooper/age blend, and nothing else moves', async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const snap = await resolveSnapshot(repoWith(owner), 'u', TZ)
    expect(snap.maxHr).toBe(181) // (175 + 187) / 2
    expect(snap.vo2max).toBe(44)
    expect(snap.source).toBe('baseline')
  })
  it('keeps the Cooper test past 90 days', async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const snap = await resolveSnapshot(repoWith([t({ testType: 'cooper12', date: day(200), maxHr: 175, durationSec: 720 })]), 'u', TZ)
    expect(snap.maxHr).toBe(181)
    expect(snap.source).toBe('baseline')
  })
  it('takes the newest Cooper, not the oldest; a newer 6MWT does not set max HR', async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const tests = [
      t({ testType: 'cooper12', date: day(80), maxHr: 170, durationSec: 720 }),
      t({ testType: 'cooper12', date: day(30), maxHr: 178, durationSec: 720 }),
      t({ testType: '6mwt', date: day(5), maxHr: 125, vo2maxEst: 40, durationSec: 360 }),
    ]
    const snap = await resolveSnapshot(repoWith(tests), 'u', TZ)
    expect(snap.maxHr).toBe(183) // (178 + 187) / 2
    expect(snap.vo2max).toBe(40) // newest estimate, picked independently
  })
  it('an early-ended Cooper newer than a full one does not set max HR', async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const tests = [
      t({ testType: 'cooper12', date: day(60), maxHr: 176, vo2maxEst: 45, durationSec: 720 }),
      t({ testType: 'cooper12', date: day(2), maxHr: 140, durationSec: 180 }),
    ]
    expect((await resolveSnapshot(repoWith(tests), 'u', TZ)).maxHr).toBe(182)
  })
  it('no usable Cooper falls back to the age estimate', async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const snap = await resolveSnapshot(repoWith([t({ testType: 'cooper12', date: day(2), maxHr: 140, durationSec: 180 })]), 'u', TZ)
    expect(snap.source).toBe('age-estimate')
  })
})

describe('#4306 full Cooper test', () => {
  it('counts a vo2maxEst row, or a row at least 90% of 12 minutes', () => {
    expect(isFullCooperTest({ testType: 'cooper12', date: 'x', vo2maxEst: 40 })).toBe(true)
    expect(isFullCooperTest({ testType: 'cooper12', date: 'x', durationSec: 648 })).toBe(true)
    expect(isFullCooperTest({ testType: 'cooper12', date: 'x', durationSec: 647 })).toBe(false)
    expect(isFullCooperTest({ testType: 'cooper12', date: 'x' })).toBe(false)
    expect(isFullCooperTest({ testType: '6mwt', date: 'x', vo2maxEst: 40, durationSec: 720 })).toBe(false)
  })
  it('zoneMaxFromTests ignores a newer early-ended test', () => {
    const full = { testType: 'cooper12', date: '2026-09-14', maxHr: 175, durationSec: 720 }
    const early = { testType: 'cooper12', date: '2026-11-01', maxHr: 140, durationSec: 180 }
    expect(zoneMaxFromTests(187, [full, early])).toEqual({ maxHr: 181, cooperPeak: 175, cooperDate: '2026-09-14' })
  })
})

describe('#4305 weekIndexSince', () => {
  const created = new Date('2026-11-23T23:00:00Z') // Tue 24 Nov 10:00 Sydney (AEDT)
  it('turns over on day 7 for a plan made in the morning', () => {
    expect(weekIndexSince(created, '2026-11-30', TZ)).toBe(0)
    expect(weekIndexSince(created, '2026-12-01', TZ)).toBe(1)
  })
  it('is not moved by a daylight-saving change inside the week', () => {
    // Sydney clocks go forward 4 Oct 2026; the plan spans it.
    const c = new Date('2026-10-02T23:00:00Z') // Sat 3 Oct 10:00 AEST
    expect(weekIndexSince(c, '2026-10-09', TZ)).toBe(0)
    expect(weekIndexSince(c, '2026-10-10', TZ)).toBe(1)
  })
  it('clamps at 0', () => {
    expect(weekIndexSince(created, '2026-11-01', TZ)).toBe(0)
  })
})

describe('#4305 hard-run gate', () => {
  it('measures from the linked activity end, else the end of the local day', () => {
    const withLog = hardRunEnd('2026-12-01', { date: '2026-12-01', startTime: '17:00', endTime: '18:00' }, TZ)
    expect(withLog.getTime()).toBe(dateStrMidnightInTz('2026-12-01', TZ).getTime() + 18 * 3_600_000)
    expect(hardRunEnd('2026-12-01', null, TZ).getTime()).toBe(dateStrMidnightInTz('2026-12-02', TZ).getTime())
    const overnight = hardRunEnd('2026-12-01', { date: '2026-12-01', startTime: '23:30', endTime: '00:30' }, TZ)
    expect(overnight.getTime()).toBe(dateStrMidnightInTz('2026-12-02', TZ).getTime() + 30 * 60_000) // ended past midnight
  })

  it('reads the HH:MM:SS clocks Postgres returns, and ignores an activity from another day', () => {
    const pg = hardRunEnd('2026-12-01', { date: '2026-12-01', startTime: '17:00:00', endTime: '18:00:00' }, TZ)
    expect(pg.getTime()).toBe(dateStrMidnightInTz('2026-12-01', TZ).getTime() + 18 * 3_600_000)
    const byDuration = hardRunEnd('2026-12-01', { date: '2026-12-01', startTime: '17:00:00', durationMin: 45 }, TZ)
    expect(byDuration.getTime()).toBe(dateStrMidnightInTz('2026-12-01', TZ).getTime() + (17 * 60 + 45) * 60_000)
    const otherDay = hardRunEnd('2026-12-01', { date: '2026-11-28', startTime: '07:00:00', endTime: '08:00:00' }, TZ)
    expect(otherDay.getTime()).toBe(dateStrMidnightInTz('2026-12-02', TZ).getTime())
  })

  it('reads a run\'s end clock through the timezone on a daylight-saving day', () => {
    // Sydney falls back on 5 Apr 2026 (03:00 AEDT -> 02:00 AEST): 18:00 that evening is 08:00 UTC,
    // one hour later than midnight + 18 h would put it, which would read the gap as an hour longer.
    const fallBack = hardRunEnd('2026-04-05', { date: '2026-04-05', startTime: '17:00', endTime: '18:00' }, 'Australia/Sydney')
    expect(fallBack.toISOString()).toBe('2026-04-05T08:00:00.000Z')
    // Spring forward on 4 Oct 2026 (02:00 AEST -> 03:00 AEDT): 18:00 is 07:00 UTC.
    const springOn = hardRunEnd('2026-10-04', { date: '2026-10-04', startTime: '17:00', endTime: '18:00' }, 'Australia/Sydney')
    expect(springOn.toISOString()).toBe('2026-10-04T07:00:00.000Z')
    // Start + duration on the fall-back day: elapsed minutes from the start instant.
    const byDuration = hardRunEnd('2026-04-05', { date: '2026-04-05', startTime: '01:30', durationMin: 120 }, 'Australia/Sydney')
    expect(byDuration.getTime()).toBe(new Date('2026-04-04T14:30:00.000Z').getTime() + 120 * 60_000)
  })

  const run = (date: string, runType: string, activityLogId: string | null = null) => ({
    id: date, userId: 'u', planId: 'p', date, runType, durationMin: 40, distanceKm: 6, targetHrLow: null, targetHrHigh: null,
    targetZoneIds: [], rationale: '', gateAction: '', status: 'completed' as const, activityLogId, updatedAt: NOW, completedAs: 'run' as const,
  })
  const gateRepo = (runs: ReturnType<typeof run>[], log: unknown = null) => {
    const getPrescribedRuns = vi.fn(async (_u: string, from: string, to: string) => runs.filter(r => r.date >= from && r.date <= to))
    return { getPrescribedRuns, repo: {
      getOuraDailyDerived: async () => [], getOuraDailySummary: async () => [], getSessionLoadsFrom: async () => [],
      getWorkoutSessionsFrom: async () => [], listSleepSessions: async () => [], getPrescribedRuns,
      getActiveProgram: async () => null, getActivityLogById: async () => log,
    } as never }
  }
  const plan = { createdAt: new Date('2026-11-01T00:00:00Z'), goalKind: 'general', targetDistanceKm: null, targetDate: null, timePerSessionMinutes: null } as never
  const fit = { maxHr: 180, restingHr: 55, vo2max: null, thresholdHr: null, weeklyBaseMinutes: 60, source: 'age-estimate' } as never

  it('a Sunday hard run is seen on Monday', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-30T02:00:00Z')) // Mon 30 Nov 13:00 Sydney
    const { repo, getPrescribedRuns } = gateRepo([run('2026-11-29', 'interval')])
    const { gate, ctx } = await assembleInputs(repo, 'u', TZ, fit, plan)
    expect(getPrescribedRuns.mock.calls[0][1]).toBe('2026-11-29')
    expect(gate.hoursSinceLastHardRun).not.toBeNull()
    expect(ctx.runsThisWeek).toHaveLength(0) // last week's run is not this week's sequence
  })
  it('an evening hard run reads as a short gap the next morning', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T20:00:00Z')) // Wed 2 Dec 07:00 Sydney
    const { repo } = gateRepo([run('2026-12-01', 'tempo', 'a1')], { date: '2026-12-01', startTime: '17:00', endTime: '18:00' })
    const { gate } = await assembleInputs(repo, 'u', TZ, fit, plan)
    expect(gate.hoursSinceLastHardRun).toBeCloseTo(13, 1) // not 31 from midnight
    const noLog = await assembleInputs(gateRepo([run('2026-12-01', 'tempo')]).repo, 'u', TZ, fit, plan)
    expect(noLog.gate.hoursSinceLastHardRun).toBeCloseTo(7, 1) // end of local day
  })
})

describe('#4307 run targets use the zones\' max', () => {
  const at = async (tests: T[]) => {
    vi.useFakeTimers(); vi.setSystemTime(NOW)
    const fitness = await resolveSnapshot(repoWith(tests), 'u', TZ)
    return { maxHr: fitness.maxHr, interval: targetsForRunType('interval', fitness) }
  }
  const restingHr = 60 // no readings, so the default
  const top = (maxHr: number) => targetsForRunType('interval', { maxHr, restingHr } as never)

  it('tested: the max and the targets are those of zoneMaxFromTests, under the raw peak', async () => {
    const cooper = t({ testType: 'cooper12', date: day(10), maxHr: 175, durationSec: 720 })
    const out = await at([cooper])
    expect(out.maxHr).toBe(zoneMaxFromTests(187, [cooper]).maxHr)
    expect(out.interval).toEqual(top(181))
    expect(out.interval).not.toEqual(top(175))
  })
  it('untested: the age estimate, as before', async () => {
    const out = await at([])
    expect(out.maxHr).toBe(187)
    expect(out.interval).toEqual(top(187))
  })
})
