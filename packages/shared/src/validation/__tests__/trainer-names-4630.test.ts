// #4630 item 1 — a trainer's names are read into the trainee's prompts, so the schema cleans them
// on the way in and refuses a name nobody can see or a muscle the app does not know.
import { describe, it, expect } from 'vitest'
import { AssignProgramBodySchema } from '../trainer'

const body = (over: { program?: string; session?: string; exercise?: string; muscles?: string[] }) => ({
  program: {
    name: over.program ?? 'Block A',
    sessions: [{
      name: over.session ?? 'Day 1',
      exercises: [{ exerciseName: over.exercise ?? 'Squat', muscleGroups: over.muscles ?? ['quads'] }],
    }],
  },
})

describe('AssignProgramBodySchema names (#4630)', () => {
  it('folds control characters and newlines in every name to single spaces', () => {
    const r = AssignProgramBodySchema.parse(body({ program: 'Block\nA', session: 'Day\u00071\r\n2', exercise: 'Back\n\nSquat' }))
    expect(r.program.name).toBe('Block A')
    expect(r.program.sessions[0].name).toBe('Day 1 2')
    expect(r.program.sessions[0].exercises[0].exerciseName).toBe('Back Squat')
  })

  it('refuses a name with nothing visible in it, at each level', () => {
    for (const blank of ['​​', '⠀', '\n\n', 'ㅤ']) {
      expect(AssignProgramBodySchema.safeParse(body({ program: blank })).success).toBe(false)
      expect(AssignProgramBodySchema.safeParse(body({ session: blank })).success).toBe(false)
      expect(AssignProgramBodySchema.safeParse(body({ exercise: blank })).success).toBe(false)
    }
  })

  it('keeps an ordinary name as it was', () => {
    const r = AssignProgramBodySchema.parse(body({ exercise: 'Romanian Deadlift (tempo 3-1-1)' }))
    expect(r.program.sessions[0].exercises[0].exerciseName).toBe('Romanian Deadlift (tempo 3-1-1)')
  })

  it('accepts the muscle names the app uses, synonyms included', () => {
    expect(AssignProgramBodySchema.safeParse(body({ muscles: ['Quads', 'lower back', 'core', 'pecs'] })).success).toBe(true)
  })

  it('drops a label the app does not know instead of refusing the program', () => {
    const parsed = AssignProgramBodySchema.safeParse(body({ muscles: ['Chest', 'Full Body', 'Rear Delts', 'Cardio', 'Legs', 'not a muscle at all'] }))
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.program.sessions[0].exercises[0].muscleGroups).toEqual(['Chest'])
  })
  it('stores a muscle label cleaned, without its newline', () => {
    const parsed = AssignProgramBodySchema.safeParse(body({ muscles: ['Chest\n', '  quads '] }))
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.program.sessions[0].exercises[0].muscleGroups).toEqual(['Chest', 'quads'])
  })
})
