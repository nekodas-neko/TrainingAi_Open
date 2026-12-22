import { describe, it, expect } from 'vitest'
import { PrescriptionSchema } from '@trainingai/shared/ai-periodization/prescription-schema'

// #3718 step 2: the model can no longer answer rest. Mocked shapes only; no model call.
const base = {
  phase: 'accumulation',
  deload: false,
  reasoning: 'ok',
  exercises: [{ session_exercise_id: 'a', name: 'Lift', sets: 3, reps: 5, pct: 75, rest_sec: 120 }],
}

describe('PrescriptionSchema phase_action', () => {
  it('rejects rest_day_recommended', () => {
    expect(PrescriptionSchema.safeParse({ ...base, phase_action: 'rest_day_recommended' }).success).toBe(false)
  })
  it.each(['stay', 'transition_recommended', 'deload_recommended', 'session_swap_recommended'])('still accepts %s', (a) => {
    expect(PrescriptionSchema.safeParse({ ...base, phase_action: a }).success).toBe(true)
  })
})
