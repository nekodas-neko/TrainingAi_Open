// #4840 — the ceilings the assign route enforces are exported for the phone's "Before you send" check. They must be the
// numbers the schema really uses, so a limit changed in one place cannot drift from the other.
import { describe, it, expect } from 'vitest'
import { ASSIGN_LIMITS, AssignProgramBodySchema, AssignedExerciseSchema } from '../trainer'

const exercise = { exerciseName: 'Squat', muscleGroups: ['quads'] }
const body = (sessions: unknown[]) => ({ program: { name: 'Block', sessions } })

describe('ASSIGN_LIMITS (#4840)', () => {
  it('is the session ceiling the schema refuses past', () => {
    const at = Array.from({ length: ASSIGN_LIMITS.maxSessions }, (_, i) => ({ name: `Day ${i}`, exercises: [exercise] }))
    expect(AssignProgramBodySchema.safeParse(body(at)).success).toBe(true)
    expect(AssignProgramBodySchema.safeParse(body([...at, { name: 'One more', exercises: [exercise] }])).success).toBe(false)
  })

  it('is the exercises-per-session ceiling the schema refuses past', () => {
    const exercises = (n: number) => Array.from({ length: n }, () => exercise)
    expect(AssignProgramBodySchema.safeParse(body([{ name: 'Big', exercises: exercises(ASSIGN_LIMITS.maxExercisesPerSession) }])).success).toBe(true)
    expect(AssignProgramBodySchema.safeParse(body([{ name: 'Big', exercises: exercises(ASSIGN_LIMITS.maxExercisesPerSession + 1) }])).success).toBe(false)
  })

  it('is the time-budget ceiling the schema refuses past', () => {
    const budget = (timeBudgetMinutes: number) => body([{ name: 'Day', timeBudgetMinutes, exercises: [exercise] }])
    expect(AssignProgramBodySchema.safeParse(budget(ASSIGN_LIMITS.maxTimeBudgetMinutes)).success).toBe(true)
    expect(AssignProgramBodySchema.safeParse(budget(ASSIGN_LIMITS.maxTimeBudgetMinutes + 1)).success).toBe(false)
  })

  it('exports the exercise rule that drops a muscle label the app does not know, and keeps the rest', () => {
    const parsed = AssignedExerciseSchema.parse({ exerciseName: 'Fly', muscleGroups: [' Chest ', 'Full Body', 'Cardio'] })
    expect(parsed.muscleGroups).toEqual(['Chest'])
  })
})
