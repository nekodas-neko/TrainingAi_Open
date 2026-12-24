/** #5085 with two main lifts: a lift capped at the one that is NOT held got there because of the hold on the other. */
import { describe, it, expect } from 'vitest'
import { capHeldFollowers, holdStoredPrescription, type CheckinHoldRecord, type HoldRowCtx } from '@trainingai/shared/ai-periodization/checkin-plan-hold'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'

const roles: Record<string, string> = { heldMain: 'primary', otherMain: 'primary', follower: 'secondary' }
const WEEK = '2031-03-03'
const plan = {
  phase: 'accumulation', deload: false,
  exercises: Object.entries({ heldMain: 75, otherMain: 60, follower: 70 }).map(([id, pct]) => ({ sessionExerciseId: id, name: id, sets: 3, reps: 8, pct, restSec: 120 })),
} as unknown as AiPrescription
const holding = (ex: { sessionExerciseId: string }): HoldRowCtx | undefined => ex.sessionExerciseId !== 'heldMain' ? undefined : {
  preference: { repRange: null, restSec: null, oneShot: null, checkinHold: { weekStart: WEEK, barKg: 50 } }, basisKg: 100, equipment: ['barbell'], bodyweight: false,
}
const pcts = (p: AiPrescription) => p.exercises.map(e => e.pct)

describe('two main lifts, one held', () => {
  it('caps the follower at the other while the hold stands, and gives its own load back after', () => {
    const held = holdStoredPrescription(plan, WEEK, holding, id => roles[id])
    expect(pcts(held)[2]).toBe(60)
    expect(held.checkinHold?.capped?.follower?.pct).toBe(70)
    expect(holdStoredPrescription(held, WEEK, holding, id => roles[id])).toBe(held)
    expect(pcts(holdStoredPrescription(held, WEEK, () => undefined, id => roles[id]))).toEqual([75, 60, 70])
  })

  it('records it for a plan being generated too', () => {
    const rows = [{ session_exercise_id: 'heldMain', pct: 50 }, { session_exercise_id: 'otherMain', pct: 60 }, { session_exercise_id: 'follower', pct: 70 }]
    const record: CheckinHoldRecord = { weekStart: WEEK, rows: { heldMain: { pct: 75, heldPct: 50 } } }
    capHeldFollowers(rows, record, id => roles[id], () => undefined)
    expect(rows[2].pct).toBe(60)
    expect(record.capped?.follower).toMatchObject({ pct: 70, heldPct: 60, by: 'heldMain' })
  })

  it('leaves alone a follower the hold did not lower', () => {
    // The other main lift was always the heavier: the follower is under the cap with or without the hold.
    const rows = [{ session_exercise_id: 'heldMain', pct: 50 }, { session_exercise_id: 'otherMain', pct: 80 }, { session_exercise_id: 'follower', pct: 90 }]
    const record: CheckinHoldRecord = { weekStart: WEEK, rows: { heldMain: { pct: 75, heldPct: 50 } } }
    capHeldFollowers(rows, record, id => roles[id], () => undefined)
    expect(record.capped).toBeUndefined()
  })
})
