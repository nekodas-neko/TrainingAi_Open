// #5064. A person says "swapped the squat", not "Barbell Back Squat". A short form names an exercise unless
// another exercise of either program could be meant. Made-up programmes.
import { describe, it, expect } from 'vitest'
import { buildExerciseNameResolver } from '../exercise-name-resolver'
import { unmentionedExerciseChanges } from '../model-program'

const day = (names: string[]) => [{ exercises: names.map(name => ({ name })) }]
const resolver = buildExerciseNameResolver<{ name: string; muscles: [] }>([])
const removed = (name: string, answer: string, kept: string[] = []) =>
  unmentionedExerciseChanges(day([name, ...kept]), day(['Leg Press', ...kept]), { resolver, answer: `${answer} A leg press went in.`, dropped: [] }).removed

describe('a short form names the exercise (#5064)', () => {
  it.each([
    ['Barbell Back Squat', 'Swapped the squat for something else.'],
    ['Barbell Back Squat', 'Swapped the back squat out.'],
    ['Barbell Row', 'Took the rows out.'],
    ['Barbell Bench Press', 'Took the bench press out.'],
    ['Barbell Bench Press', 'Took out both bench presses.'],
    ['Dumbbell Lateral Raise', 'Dropped lateral raises.'],
    ['Weighted Pull-Up', 'Dropped pull-ups.'],
    ['Weighted Pull-Up', 'Dropped pullups.'],
    ['Pullup', 'Dropped the pull ups.'],
    ['Plank', 'Dropped planks.'],
    ['Cable Crunch', 'Dropped cable crunches.'],
    ['Cable Crunch', 'Dropped the crunches.'],
    ['Barbell Romanian Deadlift', 'Took the RDLs out.'],
    ['Seated Cable Row', 'Took the cable row out.'],
    ['EZ Bar Curl', 'Took the curls out.'],
    ['Dumbbell Fly', 'Took the flies out.'],
  ])('%s: "%s"', (name, answer) => {
    expect(removed(name, answer)).toEqual([])
  })
})

describe('a short form another exercise shares does not (#5064)', () => {
  it.each([
    ['Barbell Row', 'Kept the rows.', ['Seated Cable Row']],
    ['Barbell Back Squat', 'Kept a squat.', ['Front Squat']],
    ['Barbell Back Squat', 'Kept a squat.', ['Bulgarian Split Squat']],
    ['Barbell Bench Press', 'Kept the bench press.', ['Dumbbell Bench Press']],
    ['Barbell Row', 'Your cable row is unchanged.', []],
  ])('%s: "%s"', (name, answer, kept) => {
    expect(removed(name, answer, kept)).toEqual([name])
  })
})

describe('whole words, of the same lift (#5064)', () => {
  const added = (answer: string, extra: string[] = []) =>
    unmentionedExerciseChanges(day([]), day(['Bench Press', ...extra]), { resolver, answer, dropped: [] }).added

  it('does not read "incline bench press" as "Bench Press"', () => {
    expect(added('Added incline bench press.')).toEqual(['Bench Press'])
    expect(added('Added incline bench press.', ['Incline Bench Press'])).toEqual(['Bench Press'])
  })

  it('does not find a name inside a longer word', () => {
    expect(added('Added a bench pressdown.')).toEqual(['Bench Press'])
  })
})
