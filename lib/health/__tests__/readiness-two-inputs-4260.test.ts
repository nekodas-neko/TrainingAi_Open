// #4260 item 2: no composite readiness number with fewer than two of sleep balance, HRV, resting HR
// and temperature. Every name and number here is made up.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  computeReadinessComposite, BASELINE_MIN_NIGHTS, type ReadinessCompositeInputs,
} from '@trainingai/shared/health/readiness-composite'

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

import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'

const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
holdClockAtMiddayOf(today, TZ)

const inputs = (over: Partial<ReadinessCompositeInputs> = {}): ReadinessCompositeInputs => ({
  rhrZ: null, hrvZ: null, tempZ: null, sleepBalanceZ: null, previousNightScore: 80,
  activityBalanceScore: 60, recoveryIndexHours: 4, nHistory: 40, ...over,
})

describe('the composite', () => {
  it('has no score with none of the four baseline inputs', () => {
    expect(computeReadinessComposite(inputs()).score).toBeNull()
  })
  it('has no score with exactly one, whichever it is', () => {
    for (const key of ['rhrZ', 'hrvZ', 'tempZ', 'sleepBalanceZ'] as const) {
      expect(computeReadinessComposite(inputs({ [key]: 0.4 })).score, key).toBeNull()
    }
  })
  it('has a score with exactly two', () => {
    expect(computeReadinessComposite(inputs({ rhrZ: 0.4, hrvZ: -0.2 })).score).toEqual(expect.any(Number))
  })
  it('counts a value whose normal is still being learned', () => {
    const result = computeReadinessComposite(inputs({ baselineNights: { restingHeartRate: 3, hrvBalance: 3 }, nHistory: 3 }))
    expect(result.contributors.hrvBalance.gap).toBe('awaiting_baseline')
    expect(result.score).toEqual(expect.any(Number))
  })
  it('still returns the contributors of a withheld day', () => {
    expect(computeReadinessComposite(inputs({ rhrZ: 0.4 })).contributors.restingHeartRate.input).toBe(0.4)
  })
  it('leaves a full day exactly as it was', () => {
    const { score, contributors } = computeReadinessComposite(inputs({ rhrZ: 0.4, hrvZ: -0.2, tempZ: 0.6, sleepBalanceZ: 0.1 }))
    // Both pinned to what the composite gave before the guard.
    expect({ score, contributors }).toEqual(FULL_DAY)
  })
})

const FULL_DAY = {
  score: 67,
  contributors: {
    restingHeartRate: { score: 55, provisional: false, input: 0.4, gap: null },
    hrvBalance: { score: 65, provisional: false, input: -0.2, gap: null },
    temperature: { score: 60, provisional: false, input: 0.6, gap: null },
    sleepBalance: { score: 77, provisional: false, input: 0.1, gap: null },
    previousNight: { score: 80, provisional: false, input: 80, gap: null },
    recoveryIndex: { score: 80, provisional: true, input: 4, gap: null },
    activityBalance: { score: 60, provisional: false, input: 60, gap: null },
  },
}

const days = BASELINE_MIN_NIGHTS + 8
const series = (fields: object) =>
  Array.from({ length: days }, (_, i) => ({ date: shiftDateStr(today, -(days - 1 - i)), ...fields }))

const oneInput = () => series({ restingHeartRate: 55, restingHeartRateSource: 'oura_cloud' })
const twoInputs = () => series({ restingHeartRate: 55, restingHeartRateSource: 'oura_cloud', hrvMs: 60, hrvSource: 'oura_cloud' })

const readinessPatches = () => repo.upsertOuraDailyDerived.mock.calls
  .map(c => c[2] as Record<string, unknown>).filter(p => 'readinessContributors' in p)

beforeEach(() => {
  for (const fn of Object.values(repo)) (fn as { mockClear: () => void }).mockClear()
  repo.listBodyMetrics.mockResolvedValue([])
  repo.getOuraDailyDerived.mockResolvedValue([])
})

describe('the readiness read with one input', () => {
  it('serves no number, no band and no deload', async () => {
    repo.listBodyMetrics.mockResolvedValue(oneInput())
    const out = await buildReadinessPayload('u1', TZ)
    expect(out.score).toBeNull()
    expect(out.label).toBeNull()
    expect(out.readinessDisplayScore).toBeNull()
    expect(out.hasSufficientData).toBe(false)
    expect(out.earlyDeloadRecommended).toBe(false)
  })

  it('gives no reason sentence, since neither existing one is true of the day', async () => {
    repo.listBodyMetrics.mockResolvedValue(oneInput())
    const out = await buildReadinessPayload('u1', TZ)
    expect(out.availability?.find(a => a.metric === 'readiness')).toMatchObject({ state: 'absent', gap: null })
  })

  it('stores the contributors and no score', async () => {
    repo.listBodyMetrics.mockResolvedValue(oneInput())
    await buildReadinessPayload('u1', TZ)
    expect(readinessPatches()).toHaveLength(1)
    expect(readinessPatches()[0].readinessScore).toBeUndefined()
    expect(readinessPatches()[0].readinessSource).toBe('generic-derived')
  })

  it('leaves a score already stored today, and its contributors, alone', async () => {
    repo.listBodyMetrics.mockResolvedValue(oneInput())
    repo.getOuraDailyDerived.mockResolvedValue([{ day: today, readinessScore: 72, readinessSource: 'generic-derived' }])
    await buildReadinessPayload('u1', TZ)
    expect(readinessPatches()).toHaveLength(0)
  })
})

describe('the readiness read with two inputs', () => {
  it('serves and stores the number', async () => {
    repo.listBodyMetrics.mockResolvedValue(twoInputs())
    const out = await buildReadinessPayload('u1', TZ)
    expect(out.score).toEqual(expect.any(Number))
    expect(readinessPatches()[0].readinessScore).toBe(out.score)
  })
})
