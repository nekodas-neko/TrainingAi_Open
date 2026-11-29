/**
 * #4137 (1): a re-fit of a model-written deload that soreness has lightened keeps the `preSoreness` record (#4126), so
 * clearing the soreness still puts the row's own reps, load and note back. The re-fit re-derives sets and rest from
 * the plan's baseline, so the record's sets and rest follow the re-fit's. `aggregateSignals` is mocked (as in
 * `duration-refit.test.ts`); the budget stage and the re-evaluation run for real. 0 model requests; made-up lifts.
 */
import { describe, it, expect, vi } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import { reevaluatePrescriptionForToday, type ReevaluationSignals } from '../reevaluate'

const SESSION = '00000000-0000-4000-8000-0000000041a1'
const P = '00000000-0000-4000-8000-0000000041a2', S = '00000000-0000-4000-8000-0000000041a3'
const NOW = new Date('2026-11-25T12:00:00+10:00')

const signals = {
  trainingGoal: 'strength', phase: 'accumulation', effectiveTimeBudgetMin: 90, sessionTimeBudgetMinutes: 90,
  exercises: [
    { sessionExerciseId: P, name: 'Lift p', role: 'primary', muscleGroups: ['quadriceps'], muscleAssignments: [{ muscle: 'quadriceps', role: 'main' }], transitionSec: 240, timeProfile: null },
    { sessionExerciseId: S, name: 'Lift s', role: 'secondary', muscleGroups: ['back'], muscleAssignments: [{ muscle: 'back', role: 'main' }], transitionSec: 240, timeProfile: null },
  ],
  weeklyTargets: {}, weeklyLogged: {}, checkinHold: null,
} as unknown as PrescriptionSignals
vi.mock('@trainingai/shared/ai-periodization/signals', () => ({ aggregateSignals: async () => structuredClone(signals) }))
const { refitPrescriptionToBudget } = await import('@trainingai/shared/ai-periodization/refit-prescription')

const WROTE = 'Deload week: lighter loads.'
/** A model-written deload, lightened for soreness on the primary (what `reevaluatePrescriptionForToday` stores). */
const lightened = (): AiPrescription => ({
  phase: 'accumulation', phaseAction: 'deload_recommended', deload: true, reasoning: 'r', confidence: 0.5,
  estimatedSessionDurationMin: 20, weeklyVolumeContribution: {}, durationPreset: 'standard',
  refitBaseline: { sets: { [P]: 3, [S]: 3 }, reasoning: 'r' },
  exercises: [
    {
      sessionExerciseId: P, name: 'Lift p', sets: 2, reps: 5, pct: 45, restSec: 60, deloaded: true, modelDeload: true,
      deloadNote: 'Still sore: lighter today.', preDeload: { sets: 5, reps: 5, pct: 75, restSec: 150 },
      preSoreness: { sets: 3, reps: 6, pct: 55, restSec: 90, deloadNote: WROTE },
    },
    { sessionExerciseId: S, name: 'Lift s', sets: 3, reps: 8, pct: 55, restSec: 90, deloaded: true, modelDeload: true, deloadNote: WROTE, preDeload: { sets: 4, reps: 8, pct: 70, restSec: 120 } },
  ],
} as unknown as AiPrescription)

const quiet: ReevaluationSignals = {
  soreMusclesInSession: [], recentlyTrainedMusclesInSession: [], hoursSinceLastSession: 48, activeInjuredMusclesInSession: [],
  trainingGoal: 'strength', illnessFlag: null, selfReportedSick: false,
  exercises: [{ sessionExerciseId: P, name: 'Lift p', muscleAssignments: [{ muscle: 'quadriceps', role: 'main' as const }] }, { sessionExerciseId: S, name: 'Lift s', muscleAssignments: [{ muscle: 'back', role: 'main' as const }] }],
}

const refit = async (stored: AiPrescription, preset: 'short' | 'long' | 'standard') => {
  const stores: AiPrescription[] = []
  const repo = {
    getActiveProgramWithStructureStamp: async () => ({ program: { id: 'p', sessions: [{ id: SESSION, timeBudgetMinutes: 90 }] }, structure: 's' }),
    getSessionPeriodization: async () => ({ phase: 'accumulation', phaseStartedAt: new Date(), prescription: stored, prescriptionStatus: 'accepted', prescriptionExpiresAt: new Date(Date.now() + 5 * 86_400_000) }),
    storePrescription: async (_u: string, _s: string, p: AiPrescription) => { stores.push(p); return true },
  } as never
  const res = await refitPrescriptionToBudget('u', SESSION, repo, 'UTC', preset, NOW)
  if (!res.ok) throw new Error(`no re-fit: ${res.reason}`)
  expect(stores).toHaveLength(1)
  return res.prescription
}
const row = (p: AiPrescription, id: string) => p.exercises.find(e => e.sessionExerciseId === id)!

describe('a re-fit keeps the record a soreness-lightened model deload row clears from (#4137)', () => {
  for (const preset of ['short', 'long', 'standard'] as const) {
    it(`${preset}: the record stays, its sets and rest are the re-fit's, and the clear puts the row's reps, load and note back`, async () => {
      const fitted = await refit(lightened(), preset)
      const p = row(fitted, P)
      // The rest the clear restores is the model's own (90), not the lightened row's.
      expect(p.preSoreness).toEqual({ sets: p.sets, reps: 6, pct: 55, restSec: 90, deloadNote: WROTE })
      // The soreness clears on a later read.
      const out = reevaluatePrescriptionForToday(fitted, quiet, {
        phase: 'accumulation', prescription: fitted, prescriptionStatus: 'accepted',
        prescriptionExpiresAt: new Date(NOW.getTime() + 5 * 86_400_000), sessionsInPhase: 2, underWay: false,
      }, NOW, signals)
      expect(out.needsRegenerate).toBe(false)
      const cleared = row(out.prescription, P)
      expect(cleared).toMatchObject({ reps: 6, pct: 55, deloadNote: WROTE, sets: p.sets, restSec: 90 })
      expect(cleared.preSoreness).toBeUndefined()
    })
  }

  it('a second re-fit still restores the model\'s rest (the lightened rest never enters the saved baseline)', async () => {
    for (const [first, second] of [['short', 'standard'], ['short', 'short'], ['long', 'short']] as const) {
      const once = await refit(lightened(), first)
      const twice = await refit(once, second)
      expect(row(twice, P).preSoreness?.restSec, `${first} then ${second}`).toBe(90)
    }
  })

  it('a second or later re-fit keeps the lightened row\'s own rest (60), and the record keeps the model\'s (90)', async () => {
    // The review's case: the row is lightened (rest 60) and still sore. A re-fit used to put the model's 90 back on it.
    const orders = [['short'], ['standard'], ['long'], ['short', 'standard'], ['short', 'short'], ['long', 'short'], ['short', 'long', 'standard'], ['standard', 'standard', 'standard']] as const
    for (const order of orders) {
      let plan = lightened()
      for (const preset of order) {
        const before = row(plan, P)
        plan = await refit(plan, preset)
        const p = row(plan, P)
        // The row still says it is sore and still carries the lighter load; its rest is the row's own unless the budget shortened it.
        expect(p.deloadNote, order.join('>')).toBe(before.deloadNote)
        expect(p.pct, order.join('>')).toBe(45)
        expect(p.restSec, order.join('>')).toBeLessThanOrEqual(60)
      }
      expect(row(plan, P).restSec, `${order.join('>')} on a budget that does not shorten it`).toBe(order[order.length - 1] === 'short' ? row(plan, P).restSec : 60)
      // The clear puts the model's rest back, the same however many re-fits came before it.
      if (order[order.length - 1] !== 'short') expect(row(plan, P).preSoreness?.restSec, order.join('>')).toBe(90)
    }
  })

  it('the clear never leaves the re-fit\'s bookkeeping (`fullRestSec`) on the row', async () => {
    // A record that a budget shortened carries the model's rest beside the shortened one; the clear takes the record's numbers
    // and must drop that field.
    const sourced = lightened()
    row(sourced, P).preSoreness = { sets: 3, reps: 6, pct: 55, restSec: 45, fullRestSec: 90, deloadNote: WROTE } as never
    const out = reevaluatePrescriptionForToday(sourced, quiet, {
      phase: 'accumulation', prescription: sourced, prescriptionStatus: 'accepted',
      prescriptionExpiresAt: new Date(NOW.getTime() + 5 * 86_400_000), sessionsInPhase: 2, underWay: false,
    }, NOW, signals)
    const cleared = row(out.prescription, P)
    expect(cleared).toMatchObject({ restSec: 45, reps: 6, pct: 55 })
    expect(cleared).not.toHaveProperty('fullRestSec')
    expect(cleared.preSoreness).toBeUndefined()
  })

  it('a re-fit that shortens the record\'s rest keeps the model\'s beside it, and a longer day restores it', async () => {
    // The secondary lift is the lightened one here: a shorter-than-usual day compresses a secondary's rest by a quarter.
    const plan = lightened()
    const s = row(plan, S)
    s.restSec = 120
    s.preSoreness = { sets: 3, reps: 8, pct: 70, restSec: 150, deloadNote: WROTE }
    const short = await refit(plan, 'short')
    const shortRow = row(short, S)
    expect(shortRow.restSec, 'the budget shortened the row\'s own rest').toBeLessThan(120)
    expect(shortRow.preSoreness).toMatchObject({ restSec: shortRow.restSec, fullRestSec: 150 })
    // A second re-fit on the same short day changes nothing about either rest.
    expect(row(await refit(short, 'short'), S).preSoreness).toMatchObject({ restSec: shortRow.restSec, fullRestSec: 150 })
    // A longer day puts the row's own rest back and the model's on the record.
    const back = row(await refit(short, 'long'), S)
    expect(back.restSec).toBe(120)
    expect(back.preSoreness?.restSec).toBe(150)
    expect(back.preSoreness).not.toHaveProperty('fullRestSec')
  })

  it('a row with no record is re-fitted exactly as before: none is invented', async () => {
    const plan = lightened()
    delete (row(plan, P) as { preSoreness?: unknown }).preSoreness
    const fitted = await refit(plan, 'short')
    expect(row(fitted, P)).not.toHaveProperty('preSoreness')
    expect(row(fitted, S)).not.toHaveProperty('preSoreness')
  })
})
