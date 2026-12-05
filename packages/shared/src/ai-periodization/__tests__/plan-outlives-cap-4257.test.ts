/**
 * #4257 item 3: a plan made in the last week below a phase's cap is due again once the program has
 * reached the cap (the deload's own "made before the count got there" refresh, for every phase).
 * Pure rules, no model.
 */
import { describe, it, expect } from 'vitest'
import { deloadEndDue, type ProgramDeloadCheck } from '../phase-guards'
import { servePrescriptionState } from '../prescription-expiry'
import { isAiPrescriptionPending } from '../prescription-pending'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'

const now = new Date('2026-11-10T00:00:00Z')
const live = new Date(now.getTime() + 3 * 86_400_000)
const plan = (over: Partial<AiPrescription> = {}) =>
  ({ phaseAction: 'stay', deload: false, exercises: [], ...over }) as unknown as AiPrescription
const program = (trainingWeeksDone: number, capWeeks: number | null = 6, phase: string | null = 'accumulation') =>
  ({ aligned: true, deloadFinished: false, trainingWeeksDone, capWeeks, phase } as ProgramDeloadCheck)

describe('a stored plan made before the program reached the cap is due again', () => {
  it('is due when made at week 5 and the program is now at its cap of 6', () => {
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 5 }), { phase: 'accumulation' }, program(6))).toBe(true)
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 5 }), { phase: 'accumulation' }, program(7))).toBe(true)
  })

  it('is not due below the cap, or once the plan was made at the count the program is at', () => {
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 4 }), { phase: 'accumulation' }, program(5))).toBe(false)
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 6 }), { phase: 'accumulation' }, program(6))).toBe(false)
  })

  it('is not due with no cap, an unaligned program, or no program read', () => {
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 1 }), { phase: 'accumulation' }, program(9, null))).toBe(false)
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 1 }), { phase: 'accumulation' }, { ...program(9), aligned: false })).toBe(false)
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 1 }), { phase: 'accumulation' }, null)).toBe(false)
  })

  it('spares a one-day deload, which is held until it is trained', () => {
    const oneDay = plan({ deload: true, phaseAction: 'deload_recommended', programWeeksDoneAtPlan: 5 })
    expect(deloadEndDue(oneDay, { phase: 'accumulation' }, program(6))).toBe(false)
  })

  it('every phase with a cap follows the rule', () => {
    for (const phase of ['accumulation', 'intensification', 'realisation']) {
      expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 2 }), { phase }, program(3, 3, phase))).toBe(true)
    }
  })

  it('is the program\'s phase\'s cap: a type lagging a phase behind is not refreshed by it', () => {
    const lagging = plan({ programWeeksDoneAtPlan: 5 })
    expect(deloadEndDue(lagging, { phase: 'accumulation' }, program(6, 6, 'intensification'))).toBe(false)
    expect(deloadEndDue(lagging, { phase: 'intensification' }, program(6, 6, 'intensification'))).toBe(true)
    expect(deloadEndDue(lagging, { phase: 'accumulation' }, program(6, 6, null))).toBe(false)
  })

  it('the deload rule is as it was', () => {
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 1 }), { phase: 'deload' }, { aligned: true, deloadFinished: true, trainingWeeksDone: 2 })).toBe(true)
    expect(deloadEndDue(plan({ programWeeksDoneAtPlan: 1 }), { phase: 'deload' }, { aligned: true, deloadFinished: false, trainingWeeksDone: 2 })).toBe(false)
  })
})

describe('the readers see it', () => {
  const state = { prescription: plan({ programWeeksDoneAtPlan: 5 }), prescriptionStatus: 'auto_applied' as const, prescriptionExpiresAt: live, phase: 'accumulation' as const }
  it('the served state hides the plan, as for an aged-out one', () => {
    expect(servePrescriptionState(state, now, program(6)).prescription).toBeNull()
    expect(servePrescriptionState(state, now, program(5)).prescription).not.toBeNull()
  })
  it('the plan is pending, so opening the session regenerates it; a session under way keeps it', () => {
    expect(isAiPrescriptionPending(state, { isAiDynamic: true, isBaselinePhase: false, programDeload: program(6) }, now)).toBe(true)
    expect(isAiPrescriptionPending(state, { isAiDynamic: true, isBaselinePhase: false, programDeload: program(6), underWay: true }, now)).toBe(false)
  })
})
