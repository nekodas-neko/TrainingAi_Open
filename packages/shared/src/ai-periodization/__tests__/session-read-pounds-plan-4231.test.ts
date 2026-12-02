// #4231: a pounds lift uploads the plan the phone showed (rounded up to a 2.5 lb dumbbell), so a lifter who
// did exactly that weight reads against it like for like. Server code is unchanged.
import { describe, it, expect } from 'vitest'
import { readSession, unexcusedMissAtPlan, type SessionReadSet } from '../session-read'
import { lbsToKg } from '../../workout/units'

// 7.5 kg planned; the phone shows 17.5 lb (7.94 kg), what the lifter lifts and what is now uploaded.
const shown = lbsToKg(17.5)
const set = (n: number, over: Partial<SessionReadSet> = {}): SessionReadSet => ({
  setNumber: n, reps: 8, weightKg: shown, plannedReps: 8, plannedWeightKg: shown, plannedPct: null,
  restTimeSec: 120, plannedRestSec: 120, rpe: null, rpeSource: null, hr: null, ...over,
})
const three = (...over: Partial<SessionReadSet>[]) => [1, 2, 3].map((n, i) => set(n, over[i]))

describe('a pounds set done at the uploaded plan', () => {
  it('reads as met at plan, not heavier', () => {
    const r = readSession({ sets: three(), effort: null, hrDense: null, weightStepKg: 1.134 })
    expect(r.sets.every((s) => s.cls === 'met')).toBe(true)
  })
  it('a missed rep at it is a miss at plan', () => {
    const sets = three({}, { reps: 6, restTimeSec: 120 })
    expect(readSession({ sets, effort: null, hrDense: null, weightStepKg: 1.134 }).sets[1].cls).toBe('miss')
    expect(unexcusedMissAtPlan(sets, 1.134, false)).toBe(true)
  })
  it('against the raw 7.5 kg plan the same miss would not count (the bug)', () => {
    const sets = three({}, { reps: 6, plannedWeightKg: 7.5 })
    expect(unexcusedMissAtPlan(sets, 1.134, false)).toBe(false)
  })
})
