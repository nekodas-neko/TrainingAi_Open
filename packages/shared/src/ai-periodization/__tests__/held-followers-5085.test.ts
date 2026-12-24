/**
 * #5085: a stored plan held after it was made caps the lifts that follow the main lift, and records their
 * own loads. Made-up numbers.
 */
import { describe, it, expect } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import { holdStoredPrescription, type HoldRowCtx } from '../checkin-plan-hold'

const WEEK = '2026-11-23'
const held: HoldRowCtx = {
  preference: { repRange: null, restSec: null, oneShot: null, checkinHold: { weekStart: WEEK, barKg: 45 } },
  basisKg: 76, equipment: ['barbell'], bodyweight: false,
}
const roles: Record<string, string> = { p: 'primary', s: 'secondary', a: 'accessory' }
const plan = (over: object = {}) => ({
  exercises: [
    { sessionExerciseId: 'p', pct: 72 }, { sessionExerciseId: 's', pct: 70.5 },
    { sessionExerciseId: 'a', pct: 70.5, ...over },
  ],
}) as unknown as AiPrescription
const hold = (p: AiPrescription) => holdStoredPrescription(p, WEEK, ex => (ex.sessionExerciseId === 'p' ? held : undefined), id => roles[id])
const pcts = (p: AiPrescription) => p.exercises.map(e => e.pct)

describe('#5085 — followers of a held main lift on a stored plan', () => {
  it('caps them at the held load and gives their own back when the hold goes', () => {
    const stored = hold(plan())
    const [main, second, third] = pcts(stored)
    expect([second, third]).toEqual([main, main])
    expect(hold(stored)).toBe(stored)
    const after = holdStoredPrescription(stored, '2026-11-30', () => undefined)
    expect(pcts(after)).toEqual([72, 70.5, 70.5])
    expect(after.checkinHold).toBeUndefined()
  })

  it('leaves a follower lightened for soreness as it is', () => {
    const stored = hold(plan({ pct: 66, deloaded: true }))
    expect(stored.exercises[2].pct).toBe(66)
    expect(stored.checkinHold!.capped).not.toHaveProperty('a')
    expect(holdStoredPrescription(stored, '2026-11-30', () => undefined).exercises[2].pct).toBe(66)
  })
})
