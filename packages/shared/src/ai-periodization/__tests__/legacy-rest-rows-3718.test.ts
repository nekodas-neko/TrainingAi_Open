// #3718 step 2: a plan stored before the model lost the ability to answer rest still reads safely.
// Legacy-read only, never written again. No model call.
import { describe, it, expect } from 'vitest'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { isOneDayPrescription, prescriptionAgedOut, prescriptionExpiresAt } from '../prescription-expiry'
import { aiPlanCardState } from '../plan-status'
import { pendingPlanAdoption } from '../pending-plan-adoption'
import { programMoveTarget } from '../program-phase'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'

const legacy = {
  phase: 'accumulation' as const,
  phaseAction: 'rest_day_recommended' as const,
  deload: false,
  reasoning: 'Written on a sick morning.',
  exercises: [{ sessionExerciseId: 'a', sets: 3, pct: 75 }],
} as unknown as AiPrescription

describe('a stored legacy rest row', () => {
  it('still parses on read and keeps its action', () => {
    const out = normalizeStoredPrescription(legacy, 'accumulation')
    expect(out.phaseAction).toBe('rest_day_recommended')
  })

  it('still expires at the next local midnight (#3712)', () => {
    const at = new Date('2026-11-03T09:30:00Z') // 19:30 Brisbane
    expect(isOneDayPrescription(legacy)).toBe(true)
    expect(prescriptionExpiresAt(legacy, 'Australia/Brisbane', at).toISOString()).toBe('2026-11-03T14:00:00.000Z')
    const now = new Date('2026-11-03T14:00:01Z')
    expect(prescriptionAgedOut({ prescription: legacy, prescriptionStatus: 'pending', prescriptionExpiresAt: new Date('2026-11-03T14:00:00Z') }, now)).toBe(true)
  })

  it('still reads as a rest suggestion, and is still adoptable while live', () => {
    expect(aiPlanCardState(legacy, 'pending').suggestion).toBe('rest_day')
    const now = new Date('2026-11-03T10:00:00Z')
    const adopt = pendingPlanAdoption({
      prescription: legacy, prescriptionStatus: 'pending',
      prescriptionExpiresAt: new Date('2026-11-03T14:00:00Z'), prescriptionGeneratedAt: new Date('2026-11-03T09:30:00Z'),
    } as never, 'Australia/Brisbane', now)
    expect(adopt?.kind).toBe('promote')
  })
})

describe("the program's recovery vote", () => {
  const vote = (phaseAction: string, phase = 'accumulation') => ({ phaseAction, phase })
  const transitions = [vote('transition_recommended', 'intensification'), vote('transition_recommended', 'intensification')]

  it('a legacy stored rest answer still holds the program where it is', () => {
    // Two of three types want the move, so with a `stay` as the third the program moves. The same
    // set with a legacy rest answer in its place must not. Fails if the value leaves RECOVERY_ACTIONS.
    expect(programMoveTarget([...transitions, vote('stay')] as never, 'accumulation')).toBe('intensification')
    expect(programMoveTarget([...transitions, vote('rest_day_recommended')] as never, 'accumulation')).toBeNull()
  })

  it('keeps deload_recommended as a recovery vote', () => {
    expect(programMoveTarget([...transitions, vote('deload_recommended')] as never, 'accumulation')).toBeNull()
  })
})
