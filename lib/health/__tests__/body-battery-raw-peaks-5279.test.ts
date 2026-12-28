/**
 * #5279: Body Battery's maximum takes finished days' peaks from raw heart rate, not from the stored
 * morning snapshots. Made-up numbers.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { computeBodyBatteryDay } from '../body-battery-day'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { HR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'

const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)
const STORED = 130
const RAW = 170

type Peak = { date: string; peak: number | null }

/** A stored row for `date` and the `days` before it, each with the morning's peak. */
function stubRepo(date: string, raw: () => Promise<Peak[]>, days = 20) {
  const getDailyHrPeaks = vi.fn((_u: string, _from: string, _before: string, _tz: string) => raw())
  const repo = {
    getOuraDaily: async () => [],
    getOuraDailyDerived: async () => [],
    listBodyMetrics: async () => [],
    listSleepSessions: async () => [],
    getHrForWindow: async () => [],
    getDailyHrPeaks,
    getUserById: async () => null,
    getOuraCloudSwitchDay: async () => null,
    getOuraDaytimeSignals: async () => ({ temp: [], met: [] }),
    getBodyBatteryHistory: async () => Array.from({ length: days + 1 }, (_, i) => ({
      date: shiftDateStr(date, -i), anchor: 75, anchorSource: 'readiness', endValue: 0, dayMin: 0, dayMax: 0,
      totalCharged: 0, totalDrained: 0, restingHr: 60, hrMax: 180, hrMaxObserved: STORED,
      hrSampleCount: 0, modelVersion: 'v9:x',
    })),
    getDaytimeHrvModel: async () => null,
    getWorkoutSessionsFrom: async () => [],
    getUserGoals: async () => ({ stepsGoal: 8000 }),
    listActivityLogs: async () => [],
    listFitnessTests: async () => [],
  } as unknown as WorkoutRepository
  return { repo, getDailyHrPeaks }
}

const run = (repo: WorkoutRepository, date: string) => computeBodyBatteryDay({
  repo, userId: 'u', tz: TZ, date, until: dateStrMidnightInTz(shiftDateStr(date, 1), TZ),
  computeReadinessIfMissing: false,
})

const rawDay = (date: string, back: number, peak: number | null = RAW): Peak => ({ date: shiftDateStr(date, -back), peak })

describe('the Body Battery maximum from raw heart rate (#5279)', () => {
  it('takes a finished day from raw heart rate, over the window that ends at the day', async () => {
    const { repo, getDailyHrPeaks } = stubRepo(TODAY, async () => [rawDay(TODAY, 1)])
    const out = await run(repo, TODAY)
    expect(out.response.hrMax).toMatchObject({ value: RAW, source: 'observed', peakDays: 21 })
    expect(getDailyHrPeaks).toHaveBeenCalledWith('u', shiftDateStr(TODAY, -90), TODAY, TZ)
    expect(out.degraded).toBeUndefined()
  })

  it('leaves the day being built on its stored peak', async () => {
    const out = await run(stubRepo(TODAY, async () => [rawDay(TODAY, 0)]).repo, TODAY)
    expect(out.response.hrMax.value).toBe(STORED)
  })

  it('counts a day the app was never read on', async () => {
    const out = await run(stubRepo(TODAY, async () => [rawDay(TODAY, 40)], 13).repo, TODAY)
    expect(out.response.hrMax).toMatchObject({ value: RAW, source: 'observed', peakDays: 15 })
  })

  it('gives a day with too few raw readings no peak', async () => {
    const out = await run(stubRepo(TODAY, async () => [rawDay(TODAY, 1, null)]).repo, TODAY)
    expect(out.response.hrMax.peakDays).toBe(20)
  })

  it('keeps the stored peak for a day the clean-up has reached', async () => {
    const date = shiftDateStr(TODAY, -HR_RETENTION_DAYS)
    const out = await run(stubRepo(date, async () => [rawDay(date, 1)]).repo, date)
    expect(out.response.hrMax.value).toBe(STORED)
  })

  it('leaves a lone raw day above the age estimate out', async () => {
    const out = await run(stubRepo(TODAY, async () => [rawDay(TODAY, 1, 215)]).repo, TODAY)
    expect(out.response.hrMax).toMatchObject({ value: STORED, peakDays: 20 })
  })

  it('answers from the stored peaks and marks the day when the raw read fails', async () => {
    const out = await run(stubRepo(TODAY, async () => { throw new Error('statement timeout') }).repo, TODAY)
    expect(out.response.hrMax.value).toBe(STORED)
    expect(out.degraded).toContain('observed heart rate')
  })
})
