// #4231: a pounds lift uploads the plan the phone showed (rounded up to a 2.5 lb dumbbell), so a lifter who
// did exactly that weight reads against it like for like.
import { describe, it, expect } from 'vitest'
import { readSession, unexcusedMissAtPlan, type SessionReadLog, type SessionReadSet } from '../session-read'
import { nextTimeChanges } from '../plan-progress'
import { lbsToKg } from '../../workout/units'
import { plannedLoad } from '../../workout/load-rounding'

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

describe('next time, for a pounds bar against a kg next bar', () => {
  const lifts = [{ exerciseName: 'Press', role: 'primary' as const, weightStepKg: 2.5, repCeiling: 10 }]
  const since = new Date('2026-06-01T00:00:00+10:00')
  const next = (plannedWeightKg: number | null, toKg: number, weightKg = shown) => {
    const log: SessionReadLog = {
      exerciseLogId: 'el', workoutSessionId: 'ws', programSessionId: 'ps', exerciseName: 'Press',
      loggedAt: new Date('2026-06-02T12:00:00+10:00'), estimated1rm: 20, exerciseDeloaded: false, exerciseType: 'weighted',
      session: { completed: true, isEarlyDeload: false, wasOverride: false, intensityMode: null, phaseType: 'normal', hrDense: null },
      effortVsPlan: null, effortSource: null, sets: three().map((s) => ({ ...s, plannedWeightKg, weightKg })),
    }
    return nextTimeChanges(lifts, [log], since, new Map([['Press', toKg]]))[0]?.direction
  }

  it('reads hold, not lighter', () => {
    // 55 kg planned, shown and uploaded as 122.5 lb (55.57 kg); the next kg bar is 55 again.
    expect(next(lbsToKg(122.5), 55)).toBe('hold')
    expect(next(shown, 7.5)).toBe('hold')
  })
  it('a gap of a whole kg plate step still moves', () => {
    expect(next(55, 52.5)).toBe('down')
    expect(next(10, 11.25)).toBe('up')
    expect(next(11.25, 10)).toBe('down')
  })
  // #5023: a real 1.25 kg step on a pounds dumbbell is always a heavier dumbbell on the screen.
  it('every 1.25 kg dumbbell step from 5 to 60 kg reads as it moves', () => {
    for (let from = 5; from < 60; from += 1.25) {
      const plan = plannedLoad(from, 'lb').kg
      expect(next(plan, from + 1.25, plan), `${from} up`).toBe('up')
      expect(next(plannedLoad(from + 1.25, 'lb').kg, from), `${from} down`).toBe('down')
    }
  })
  it('a held pounds lift reads hold at every dumbbell load', () => {
    for (let kg = 5; kg <= 60; kg += 1.25) {
      expect(next(plannedLoad(kg, 'lb').kg, kg), `${kg}`).toBe('hold')
    }
  })
  it('a kg plan is compared as stored', () => {
    for (let kg = 5; kg <= 60; kg += 1.25) {
      expect(next(kg, kg), `${kg} held`).toBe('hold')
      expect(next(kg, kg + 1.25), `${kg} up`).toBe('up')
      expect(next(kg + 1.25, kg), `${kg} down`).toBe('down')
    }
  })
  it('with no planned weight, the done weight is compared as before', () => {
    expect(next(null, 40, 41)).toBe('down')
  })
})
