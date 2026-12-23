/**
 * #5013: an abs injury removes core exercises too. The library names the muscle `core` and the area list offers
 * `abs`, so the two are one area: for the exercise filter, the swap lists, the in-session notice and the
 * duplicate check. Made-up names only; no model is called.
 */
import { describe, it, expect } from 'vitest'
import { activeInjuredMuscles } from '@trainingai/shared/workout/injury-context'
import { excludeInjuredExercises, injurySafeAlternatives } from '@trainingai/shared/workout/injury-substitution'
import { INJURY_AREAS, conflictingActiveInjury, injuryAreaKey } from '@trainingai/shared/injury-area'
import type { Injury } from '@trainingai/shared/types/injury'
import { injuredMusclesFor } from '@/components/workout/injury-muscles'

const injury = (muscleName: string): Injury => ({
  id: 'i1', userId: 'u1', muscleName, severity: 'mild', notes: null,
  startedDate: '2026-11-01', resolvedDate: null, createdAt: '', updatedAt: '',
})
const entry = (name: string, main: string, secondary: string[] = []) => ({
  name, equipment: ['Cable'],
  muscles: [{ muscle: main, role: 'main' }, ...secondary.map(muscle => ({ muscle, role: 'secondary' }))],
})
const library = [
  entry('Test crunch', 'core'),
  entry('Test carry', 'forearms', ['core']),
  entry('Test twist', 'obliques'),
  entry('Test leg raise', 'hip flexors', ['abs']),
  entry('Test side raise', 'abductors'),
  entry('Test side plank', 'obliques'),
]
const names = (rows: { name: string }[]) => rows.map(r => r.name)

describe('abs and core are one injured area', () => {
  it.each(['abs', 'core', ' Core ', 'ABS'])('%j removes every exercise of either name, in any role', stored => {
    expect(names(excludeInjuredExercises(library, activeInjuredMuscles([injury(stored)]))))
      .toEqual(['Test twist', 'Test side raise', 'Test side plank'])
  })

  it('offers no swap that trains the area', () => {
    const offered = injurySafeAlternatives({ name: 'Test plank', mainMuscles: ['obliques', 'core'] }, ['abs'], library)
    expect(names(offered)).toEqual(['Test twist', 'Test side plank'])
  })

  it('still matches a swap by a safe core muscle written either way', () => {
    // Obliques are injured; the lift's safe main muscle arrives as `abs` and the library says `core`.
    const offered = injurySafeAlternatives({ name: 'Test plank', mainMuscles: ['abs'] }, ['obliques'], library)
    expect(names(offered)).toEqual(['Test crunch'])
  })

  it('marks a core exercise in the session for an abs injury', () => {
    expect(injuredMusclesFor({ mainMuscles: ['core'], secondaryMuscles: [] }, [injury('abs')])).toEqual(['core'])
  })

  it('is one area for the duplicate check', () => {
    expect(injuryAreaKey('core')).toBe(injuryAreaKey('abs'))
    expect(conflictingActiveInjury([injury('core')], 'abs')?.id).toBe('i1')
  })

  it('leaves every other listed area its own', () => {
    expect(new Set(INJURY_AREAS.map(injuryAreaKey)).size).toBe(INJURY_AREAS.length)
    expect(names(excludeInjuredExercises(library, ['obliques']))).not.toContain('Test twist')
    expect(names(excludeInjuredExercises(library, ['obliques']))).toContain('Test crunch')
  })

  it('offers abductors as an area, and it removes what trains them', () => {
    expect(INJURY_AREAS).toContain('abductors')
    expect(names(excludeInjuredExercises(library, ['abductors']))).not.toContain('Test side raise')
  })
})
