/** #5120: "Heavier" and "Lighter, as you asked" only while the step still moves the weight. */
import { describe, it, expect } from 'vitest'
import { NOTE_HEAVIER, NOTE_LIGHTER, planRowNote } from '@trainingai/shared/ai-periodization/plan-note'

const note = (loadStep: 'heavier' | 'lighter', loadStepMark: number | undefined, pct: number) =>
  planRowNote({ sessionExerciseId: 'a', pct, autoregNote: 'own', liftPreference: { loadStep, loadStepMark } }, undefined).note

describe('a step taken back', () => {
  it('keeps the plan’s own note when the row is back at the load without the step', () => {
    expect(note('heavier', 72.5, 72.5)).toBe('own')
    expect(note('lighter', 70, 68)).toBe('own')
  })
  it('names a step that shows on the row', () => {
    expect(note('heavier', 72.5, 74)).toBe(NOTE_HEAVIER)
    expect(note('lighter', 70, 70)).toBe(NOTE_LIGHTER)
  })
  it('a plan stored before the mark reads as it did', () => {
    expect(note('heavier', undefined, 60)).toBe(NOTE_HEAVIER)
    expect(note('lighter', undefined, 60)).toBe(NOTE_LIGHTER)
  })
})
