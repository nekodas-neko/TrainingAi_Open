/**
 * #4426: an injury's area is matched by one rule everywhere. A stored area that differs from its normal form
 * only by case or whitespace (a trailing space, a doubled inner space, mixed case, a no-break space) must
 * filter exercises exactly as the plain spelling does. Made-up names only; no model is called.
 */
import { describe, it, expect } from 'vitest'
import { activeInjuredMuscles } from '@trainingai/shared/workout/injury-context'
import { excludeInjuredExercises, injurySafeAlternatives } from '@trainingai/shared/workout/injury-substitution'
import { injuryAreaKey, normalizeInjuryArea, INJURY_AREA_WHITESPACE } from '@trainingai/shared/injury-area'
import type { Injury } from '@trainingai/shared/types/injury'

const injury = (muscleName: string, over: Partial<Injury> = {}): Injury => ({
  id: 'i1', userId: 'u1', muscleName, severity: 'mild', notes: null,
  startedDate: '2026-11-01', resolvedDate: null, createdAt: '', updatedAt: '', ...over,
})
const entry = (name: string, main: string, secondary: string[] = []) => ({
  name, equipment: ['Cable'],
  muscles: [{ muscle: main, role: 'main' }, ...secondary.map(muscle => ({ muscle, role: 'secondary' }))],
})
const library = [
  entry('Test row', 'upper back', ['biceps']),
  entry('Test pulldown', 'lats', ['biceps']),
  entry('Test fly', 'chest'),
  entry('Test press', 'chest', ['triceps']),
]

const SPELLINGS = [
  ['a trailing space', 'upper back '],
  ['a leading space', ' upper back'],
  ['a doubled inner space', 'upper  back'],
  ['mixed case', 'Upper Back'],
  ['a no-break space', 'upper back'],
  ['mixed case and a no-break space', 'UPPER Back '],
] as const

describe('the one key for an injury area', () => {
  it.each(SPELLINGS)('%s is the key of the plain spelling', (_n, stored) => {
    expect(injuryAreaKey(stored)).toBe('upper back')
    expect(activeInjuredMuscles([injury(stored)])).toEqual(['upper back'])
  })

  it('keeps case when it normalises, and folds it only in the key', () => {
    expect(normalizeInjuryArea('  Left  Shoulder ')).toBe('Left Shoulder')
    expect(injuryAreaKey('  Left  Shoulder ')).toBe('left shoulder')
  })

  it('names the whitespace set the SQL key is built from', () => {
    expect(INJURY_AREA_WHITESPACE).toContain('\\u00a0')
  })
})

describe('an injury stored with odd whitespace or case still filters exercises', () => {
  it.each(SPELLINGS)('%s: the exercise list drops what trains the area', (_n, stored) => {
    const kept = excludeInjuredExercises(library, activeInjuredMuscles([injury(stored)])).map(e => e.name)
    expect(kept).toEqual(['Test pulldown', 'Test fly', 'Test press'])
  })

  it.each(SPELLINGS)('%s: the swap list offers nothing that trains the area', (_n, stored) => {
    const alts = injurySafeAlternatives(
      { name: 'Test bench', mainMuscles: ['chest'] },
      activeInjuredMuscles([injury(stored, { muscleName: stored }), injury('triceps', { id: 'i2' })]),
      library,
    ).map(e => e.name)
    expect(alts).toEqual(['Test fly'])
    expect(alts).not.toContain('Test row')
  })

  it('does not move for an area already in its normal form', () => {
    const kept = excludeInjuredExercises(library, activeInjuredMuscles([injury('upper back')])).map(e => e.name)
    expect(kept).toEqual(['Test pulldown', 'Test fly', 'Test press'])
  })
})
