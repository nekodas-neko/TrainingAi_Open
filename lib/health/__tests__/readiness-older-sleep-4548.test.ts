// #4548 — the `older sleep` read: today's ring-less night is on the generic body metrics while today's sleep
// session has not landed, so the Sleep Score's baselines come from nights before the 28-day load window.
// When that read is lost the readiness row is not stored and the read is named; the next clean pass
// stores exactly what a never-failed one does. Driven through the real `buildReadinessPayload`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { BASELINE_MIN_NIGHTS } from '@trainingai/shared/health/readiness-composite'

const repo = {
  listBodyMetrics: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  listSleepSessions: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getWorkoutSessionsFrom: vi.fn(async (_u: string, _f: Date) => [] as unknown[]),
  getOuraDaily: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getActiveProgram: vi.fn(async (_u: string) => null),
  getHrForWindow: vi.fn(async (_u: string, _f: Date, _t: Date) => [] as unknown[]),
  getOuraDailySummary: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  // #4548: the payload now names a swallowed read, so a fake repository has to answer it.
  getRecoveryContributors: vi.fn(async () => []),
  getOvernightRecoveryHours: vi.fn(async () => []),
  getOuraCloudSwitchDay: vi.fn(async () => null),
  getOuraCloudMetChangedAt: vi.fn(async () => []),
  listDoseEvents: vi.fn(async () => []),
  getPerMinuteMovementSeries: vi.fn(async () => []),
  listActivityLogs: vi.fn(async () => []),
  getObservedHrProfile: vi.fn(async () => ({ min: null, max: null, avg: null, sampleCount: 0, isReliable: false, outOfBandRejected: 0, highestPlausible: null })),
  listFitnessTests: vi.fn(async () => []),
  getOuraDailyDerived: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getLatestOuraCloudVitals: vi.fn(async (_u: string) => null),
  getMoodLog: vi.fn(async (_u: string, _d: string) => null),
  getUserById: vi.fn(async (_u: string) => ({ timezone: 'Australia/Brisbane', dateOfBirth: '1990-01-01', sex: 'male', heightCm: 180 })),
  getUserGoals: vi.fn(async (_u: string) => ({ stepsGoal: null })),
  upsertOuraDailyDerived: vi.fn(async (_u: string, _d: string, _p: Record<string, unknown>) => undefined),
  upsertOuraDailySummary: vi.fn(async () => undefined),
}

vi.mock('@/lib/data', () => ({
  getRepository: async () => repo,
  getRepositoryAsync: async () => repo,
}))

// Pinned to V1 whatever `SLEEP_SCORE_V2_FROM` holds: these nights are dated relative to today, so a
// cutover set at or before today would move their sleep scores and turn the goldens red. The constant
// is read through the module's own binding, so the mock also defaults `computeSleepScore` to V1.
vi.mock('@trainingai/shared/health/sleep-score', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@trainingai/shared/health/sleep-score')>()
  return {
    ...actual,
    SLEEP_SCORE_V2_FROM: null,
    computeSleepScore: ((session, tz, opts) =>
      actual.computeSleepScore(session, tz, { v2From: null, ...opts })) as typeof actual.computeSleepScore,
  }
})

import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { resetWithheldWriteReports } from '@/lib/health/withheld-write-report'
import { shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const HOUR = 3_600_000
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-18'

/** `days` nights ending the morning `lastDaysAgo` days ago; the body rows run to today (the generic night). */
function history(days: number, lastDaysAgo: number) {
  const wakeDays = Array.from({ length: days }, (_, i) => shiftDateStr(TODAY, -(lastDaysAgo + days - 1 - i)))
  const sleep = wakeDays.map((d, i) => {
    const mid = dateStrMidnightInTz(d, TZ).getTime()
    return {
      id: `s${i}`, date: d, ouraId: `cloud-${d}`,
      sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
      durationHours: 7.4, deepSleepHours: 1.4, remSleepHours: 1.6, lightSleepHours: 4.4, awakHours: 0.6,
      efficiency: 90, avgHrv: 50 + (i % 3), restingHeartRate: 52 + (i % 2), respiratoryRate: 14.5,
      durationSource: 'oura_cloud', respiratoryRateSource: 'oura_cloud',
    }
  })
  const bodyDays = [...wakeDays, ...(lastDaysAgo > 0 ? Array.from({ length: lastDaysAgo }, (_, i) => shiftDateStr(TODAY, -(lastDaysAgo - 1 - i))) : [])]
  const body = bodyDays.map((d, i) => ({
    date: d, hrvMs: 50 + (i % 3), restingHeartRate: 52 + (i % 2),
    hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud',
  }))
  return { sleep, body }
}

const readinessWrites = () => repo.upsertOuraDailyDerived.mock.calls
  .filter(([, , patch]) => patch.readinessScore !== undefined)
  .map(([, day, patch]) => ({ day, score: patch.readinessScore }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00+10:00`) })
  for (const fn of Object.values(repo)) (fn as { mockClear: () => void }).mockClear()
  resetWithheldWriteReports()
})
afterEach(() => { vi.useRealTimers() })

describe("the 'older sleep' read (#4548)", () => {
  const OLDER_TO = shiftDateStr(TODAY, -20)
  const setup = (lost: boolean) => {
    const { sleep, body } = history(BASELINE_MIN_NIGHTS + 8, 1)
    repo.listBodyMetrics.mockResolvedValue(body)
    repo.listSleepSessions.mockImplementation(async (_u: string, f: string, t: string) => {
      if (lost && t < OLDER_TO) throw new Error('connection terminated unexpectedly')
      return sleep.filter(s => s.date >= f && s.date <= t)
    })
  }

  it('a healthy pass stores today and carries no mark', async () => {
    setup(false)
    const out = await buildReadinessPayload('u1', TZ)
    expect(out).not.toHaveProperty('degraded')
    expect(readinessWrites().map(w => w.day)).toEqual([TODAY])
  })

  it('lost: named, readiness not stored; the next clean pass stores what a never-failed pass stores', async () => {
    setup(false)
    await buildReadinessPayload('u1', TZ)
    const healthy = readinessWrites()
    expect(healthy).toHaveLength(1)
    repo.upsertOuraDailyDerived.mockClear()

    setup(true)
    const lost = await buildReadinessPayload('u1', TZ)
    expect(lost.degraded).toEqual(['older sleep'])
    expect(readinessWrites()).toEqual([])
    expect(lost.readinessDisplayScore).not.toBeNull()

    repo.upsertOuraDailyDerived.mockClear()
    setup(false)
    const again = await buildReadinessPayload('u1', TZ)
    expect(again).not.toHaveProperty('degraded')
    expect(readinessWrites()).toEqual(healthy)
  })

  it("the older nights' own device lookup lost (the read answers): named as the switch day, readiness not stored", async () => {
    const { sleep, body } = history(BASELINE_MIN_NIGHTS + 8, 1)
    repo.listBodyMetrics.mockResolvedValue(body)
    // Only the older read is told of the loss, so only the hook on THAT read can name it.
    repo.listSleepSessions.mockImplementation(async (...a: unknown[]) => {
      const [, f, t] = a as [string, string, string]
      if (t < OLDER_TO) (a[3] as { onSwitchDayUnread?: () => void } | undefined)?.onSwitchDayUnread?.()
      return sleep.filter(s => s.date >= f && s.date <= t)
    })
    const out = await buildReadinessPayload('u1', TZ)
    expect(out.degraded).toEqual(['switch day'])
    expect(readinessWrites()).toEqual([])
  })
})

// The profile resolver's own marks (#4548): named on the answer, nothing stored from them.
describe("the heart rate profile's own marks (#4548)", () => {
  const setup = (lose: 'resting' | 'sleep' | null) => {
    const { sleep, body } = history(BASELINE_MIN_NIGHTS + 8, 0)
    let fired = false
    repo.listSleepSessions.mockImplementation(async (...a: unknown[]) => {
      const [, f, t] = a as [string, string, string]
      // The resolver reads its sleep window with three arguments; the payload passes its switch-day hook as a fourth.
      if (lose === 'sleep' && a.length === 3 && !fired) { fired = true; throw new Error('connection terminated unexpectedly') }
      return sleep.filter(x => x.date >= f && x.date <= t)
    })
    repo.listBodyMetrics.mockImplementation(async (_u: string, f: string, t: string) => {
      // The resolver reads the resting window first, before the payload's own read.
      if (lose === 'resting' && !fired) { fired = true; throw new Error('connection terminated unexpectedly') }
      return body.filter(x => x.date >= f && x.date <= t)
    })
  }

  it('healthy: no mark', async () => {
    setup(null)
    expect(await buildReadinessPayload('u-healthy', TZ)).not.toHaveProperty('degraded')
  })

  it("an unreadable resting heart rate is named, and today's readiness is still stored", async () => {
    setup('resting')
    const out = await buildReadinessPayload('u-resting', TZ)
    expect(out.degraded).toEqual(['resting heart rate'])
    expect(readinessWrites().map(w => w.day)).toEqual([TODAY])
  })

  it('a lost sleep read behind the resting mean is named', async () => {
    setup('sleep')
    const out = await buildReadinessPayload('u-sleep', TZ)
    expect(out.degraded).toEqual(['resting heart rate version'])
    expect(readinessWrites().map(w => w.day)).toEqual([TODAY])
  })
})
