/**
 * #5051: a session with two main lifts. The followers' cap kept in the hold's record never changes what is
 * served: a plan with it reads as the same plan without it, where only the reader's role cap applies.
 * Loads are pcts, made up.
 */
import { describe, it, expect } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { capHeldFollowers, holdPlanRows, holdStoredPrescription, type HoldRowCtx } from '../checkin-plan-hold'
import { restatePlan } from '../lift-preference-restate'
import type { LiftPreference } from '../lift-preference'

const WEEK = '2026-11-23'
const LATER = '2026-11-30'
const BASIS = 126
const BARBELL = ['barbell']
const ROLE: Record<string, string> = { x: 'primary', y: 'primary', z: 'secondary', a: 'accessory' }
const roles = new Map(Object.entries(ROLE))

type Held = Partial<Record<string, number>>
const pref = (barKg: number): LiftPreference => ({ repRange: null, restSec: null, oneShot: null, checkinHold: { weekStart: WEEK, barKg } })
const ctxOf = (held: Held) => (id: string): HoldRowCtx | undefined =>
  held[id] == null ? undefined : { preference: pref(held[id]!), basisKg: BASIS, equipment: BARBELL, bodyweight: false }

/** The plan stored with `held`, with the followers capped in it or left to the reader. */
function stored(own: Record<string, number>, held: Held, capped: boolean): AiPrescription {
  const rows = Object.entries(own).map(([id, pct]) => ({ session_exercise_id: id, pct }))
  const { pct, record } = holdPlanRows(rows.map(r => ({ id: r.session_exercise_id, pct: r.pct })), ctxOf(held))
  for (const r of rows) r.pct = pct.get(r.session_exercise_id) ?? r.pct
  if (capped) capHeldFollowers(rows, record, id => ROLE[id], () => undefined)
  return {
    phase: 'accumulation', deload: false,
    exercises: rows.map(r => ({ sessionExerciseId: r.session_exercise_id, name: r.session_exercise_id, sets: 3, reps: 6, pct: r.pct, restSec: 120 })),
    ...(record && { checkinHold: record }),
  } as unknown as AiPrescription
}
const served = (p: AiPrescription, week: string, held: Held) =>
  normalizeStoredPrescription(holdStoredPrescription(structuredClone(p), week, ex => ctxOf(held)(ex.sessionExerciseId)), 'accumulation', roles)
    .exercises.map(e => [e.sessionExerciseId, e.pct])
const restate = (p: AiPrescription, id: string, min: number) => restatePlan(
  { slots: [{ programSessionId: 'push', sessionExerciseId: id, role: ROLE[id] }], trainingGoal: 'strength', bodyweight: false, basisKg: BASIS, equipment: BARBELL },
  { programSessionId: 'push', phase: 'accumulation', prescription: structuredClone(p) },
  { repRange: { min, max: min + 2 }, restSec: null, oneShot: null },
)

describe('#5051 — two main lifts and a hold', () => {
  it('serves the same with the followers’ cap recorded as without it', () => {
    const bad: string[] = []
    let cappedPlans = 0
    for (const x of [70, 75, 80]) for (const y of [68, 74.5, 79]) for (const z of [65, 73, 78]) {
      const own = { x, y, z, a: 66 }
      const bar = (id: 'x' | 'y') => prescribedBar(BASIS, own[id], BARBELL)!
      const holds: Held[] = [5, 12.5].flatMap(down => [
        { x: bar('x') - down }, { y: bar('y') - down }, { x: bar('x') - down, y: bar('y') - 2.5 }, { x: bar('x') - 2.5, y: bar('y') - down },
      ])
      for (const held of holds) {
        const withCap = stored(own, held, true)
        const without = stored(own, held, false)
        if (withCap.checkinHold?.capped) cappedPlans++
        const compare = (what: string, a: AiPrescription, b: AiPrescription) => {
          for (const [week, now] of [[WEEK, held], [WEEK, { x: held.x }], [WEEK, { y: held.y }], [WEEK, {}], [LATER, {}]] as [string, Held][]) {
            const [got, want] = [served(a, week, now), served(b, week, now)].map(v => JSON.stringify(v))
            if (got !== want) bad.push(`${JSON.stringify({ own, held, what, week, now })}: ${got} not ${want}`)
          }
        }
        compare('as stored', withCap, without)
        for (const id of ['x', 'y']) for (const min of [2, 12]) compare(`${id} at ${min} reps`, restate(withCap, id, min), restate(without, id, min))
      }
    }
    expect(cappedPlans).toBeGreaterThan(50)
    expect({ count: bad.length, first: bad.slice(0, 3) }).toEqual({ count: 0, first: [] })
  })
})
