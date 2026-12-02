import { kgToLbs, lbsToKg } from '@trainingai/shared/workout/units';
import { plannedKg, roundLoad, weightStep } from './targets';
import type { WorkoutExercise } from './workout';

const same = (a: string, b: string) => Math.abs(Number(a) - Number(b)) < 1e-6;
const number = /^-?\d+(\.\d+)?$/;

/**
 * #4225: a recorded set that was done at a weight other than the one it was filled in with carries
 * the difference to the later sets of the lift, so a ramp keeps its shape and straight sets get the
 * same number. Only a later set that has not been recorded and still holds its own filled-in weight
 * moves; one the lifter edited by hand never does. The difference is worked in the lift's unit, then
 * rounded: up to a real 2.5 lb dumbbell for pounds, to the equipment step for kilograms. A set
 * saved before this build has no filled-in weight and is left alone. `plannedWeight` and every
 * other planned field are untouched.
 */
export function carryWeightForward(exercise: WorkoutExercise, setId: string): WorkoutExercise {
  const index = exercise.sets.findIndex((set) => set.id === setId);
  const recorded = exercise.sets[index];
  if (
    !recorded ||
    recorded.filledWeight == null ||
    !number.test(recorded.weight.trim()) ||
    !number.test(recorded.filledWeight) ||
    same(recorded.weight, recorded.filledWeight)
  ) {
    return exercise;
  }
  const pounds = exercise.weightUnit === 'lb';
  const toUnit = (kg: number) => (pounds ? kgToLbs(kg) : kg);
  const difference = toUnit(Number(recorded.weight)) - toUnit(Number(recorded.filledWeight));
  const step = weightStep(exercise.equipment);
  return {
    ...exercise,
    sets: exercise.sets.map((set, position) => {
      if (
        position <= index ||
        set.completedAt !== null ||
        set.filledWeight == null ||
        !number.test(set.filledWeight) ||
        !same(set.weight, set.filledWeight)
      ) {
        return set;
      }
      const target = toUnit(Number(set.filledWeight)) + difference;
      const kg = pounds
        ? plannedKg(lbsToKg(target), 'lb')
        : exercise.exerciseType === 'bodyweight'
          ? Math.round(target / step) * step
          : roundLoad(target, step);
      const weight = String(Math.round(kg * 1e6) / 1e6);
      return { ...set, weight, filledWeight: weight };
    }),
  };
}
