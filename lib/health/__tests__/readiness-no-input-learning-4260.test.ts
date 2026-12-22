// #4260 item 1: a readiness day whose baseline inputs are all `no_input` is still learning, not
// mature. Every name and number here is made up.
import { describe, it, expect } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { storedReadinessLearning } from '@trainingai/shared/health/readiness-composite'
import { computeTrainingStress } from '@trainingai/shared/health/training-stress'
import { assembleInputs } from '@trainingai/shared/running/assemble-plan-context'
import { todayInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
holdClockAtMiddayOf(today, TZ)

const noInput = { gap: 'no_input' }
const scored = { gap: null }
const contributors = (gap: object) => ({ restingHeartRate: gap, hrvBalance: gap, temperature: gap, sleepBalance: gap })

describe('storedReadinessLearning with nothing to score', () => {
  it('is learning when every baseline input is no_input', () => {
    expect(storedReadinessLearning(contributors(noInput))).toBe(true)
  })
  it('is not learning once one baseline input was scored', () => {
    expect(storedReadinessLearning({ ...contributors(noInput), hrvBalance: scored })).toBe(false)
  })
  it('still cannot say for a row without gaps', () => {
    expect(storedReadinessLearning({ hrvBalance: { score: 70 } })).toBeNull()
  })
})

describe('the readers of an all-no_input day', () => {
  it('training stress is gated as learning', () => {
    const result = computeTrainingStress({
      startTimestampMs: 0, metsPerMinute: [], age: 30, sex: 'female', rhr: 55,
      readiness: 70, readinessModelVersion: null,
      readinessProvisional: storedReadinessLearning(contributors(noInput))!,
      vo2maxInputs: {} as never, tzChange: 0,
    })
    expect(result).toMatchObject({ status: 'gated', reason: 'readiness_learning' })
  })

  it('the run plan reads it as provisional', async () => {
    const row = { day: today, readinessScore: 70, readinessSource: 'generic-derived', readinessContributors: contributors(noInput) }
    const repo = {
      getOuraDailyDerived: async () => [row], getOuraDailySummary: async () => [],
      getSessionLoadsFrom: async () => [], getWorkoutSessionsFrom: async () => [],
      listSleepSessions: async () => [], getPrescribedRuns: async () => [], getActiveProgram: async () => null,
    } as never
    const plan = { createdAt: new Date(), goalKind: 'general', targetDistanceKm: null, targetDate: null, timePerSessionMinutes: null } as never
    expect((await assembleInputs(repo, 'u', TZ, {} as never, plan)).gate.readinessProvisional).toBe(true)
  })
})
