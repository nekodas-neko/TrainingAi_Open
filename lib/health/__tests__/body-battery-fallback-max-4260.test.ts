/**
 * #4260 item 3: with under 14 days of heart-rate peaks, Body Battery's ceiling is the zones'
 * (`zoneMaxFromTests`), so a Cooper test counts. An observed ceiling is unchanged. Made-up numbers.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { computeBodyBatteryDay } from '../body-battery-day'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { hrMaxFromAge } from '@trainingai/shared/health/hr-zones'

const TZ = 'Australia/Brisbane'
const DATE = '2026-10-25'
const until = dateStrMidnightInTz(shiftDateStr(DATE, 1), TZ)
// No date of birth on the stub user, so the age estimate is that of the default age.
const AGE_MAX = hrMaxFromAge(null)
const PEAK = AGE_MAX - 11
const COOPER = { testType: 'cooper12', date: '2026-10-01', maxHr: AGE_MAX - 10, durationSec: 720, vo2maxEst: 40 }

function stubRepo(peakDays: number, tests: () => Promise<unknown[]>) {
  const listFitnessTests = vi.fn(tests)
  const repo = {
    getOuraDaily: async () => [],
    getOuraDailyDerived: async () => [],
    listBodyMetrics: async () => [],
    listSleepSessions: async () => [],
    getDailyHrPeaks: async () => [],
    getHrForWindow: async () => [],
    getUserById: async () => null,
    getOuraCloudSwitchDay: async () => null,
    getOuraDaytimeSignals: async () => ({ temp: [], met: [] }),
    getBodyBatteryHistory: async () => Array.from({ length: peakDays + 1 }, (_, i) => ({
      date: shiftDateStr(DATE, -i), anchor: 75, anchorSource: 'readiness', endValue: 0, dayMin: 0, dayMax: 0,
      totalCharged: 0, totalDrained: 0, restingHr: 60, hrMax: 180, hrMaxObserved: i === 0 ? null : PEAK,
      hrSampleCount: 0, modelVersion: 'v9:x',
    })),
    getDaytimeHrvModel: async () => null,
    getWorkoutSessionsFrom: async () => [],
    getUserGoals: async () => ({ stepsGoal: 8000 }),
    listActivityLogs: async () => [],
    listFitnessTests,
  } as unknown as WorkoutRepository
  return { repo, listFitnessTests }
}

const run = (repo: WorkoutRepository) =>
  computeBodyBatteryDay({ repo, userId: 'u', tz: TZ, date: DATE, until, computeReadinessIfMissing: false })

describe('Body Battery fallback ceiling (#4260)', () => {
  it('blends the newest Cooper peak into the fallback, using tests up to the day', async () => {
    const { repo, listFitnessTests } = stubRepo(13, async () => [COOPER])
    const out = await run(repo)
    expect(out.snapshot.hrMax).toBe(AGE_MAX - 5)
    expect(listFitnessTests).toHaveBeenCalledWith('u', '2000-01-01', DATE)
  })

  it('stays the age estimate with no test', async () => {
    const out = await run(stubRepo(13, async () => []).repo)
    expect(out.snapshot.hrMax).toBe(AGE_MAX)
    expect(out.degraded).toBeUndefined()
  })

  it('leaves the observed ceiling alone and reads no test', async () => {
    const { repo, listFitnessTests } = stubRepo(14, async () => [COOPER])
    expect((await run(repo)).snapshot.hrMax).toBe(PEAK)
    expect(listFitnessTests).not.toHaveBeenCalled()
  })

  it('names a failed test read, so the row is not stored', async () => {
    const out = await run(stubRepo(13, async () => { throw new Error('down') }).repo)
    expect(out.degraded).toContain('fitness tests')
  })
})
