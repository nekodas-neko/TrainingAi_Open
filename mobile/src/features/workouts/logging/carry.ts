import { kgToLbs, lbsToKg } from '@trainingai/shared/workout/units';
import { weightStep } from './targets';
import type { WorkoutExercise } from './workout';

const same = (a: string, b: string) => Math.abs(Number(a) - Number(b)) < 1e-6;
const number = /^-?\d+(\.\d+)?$/;

/**
 * #4225: a recorded set that was done at a weight other than the one it was filled in with carries
 * the difference to the later sets of the lift, so a ramp keeps its shape and straight sets get the
 * same number. Only a later set that has not been recorded and still holds its own filled-in weight
 * moves; one the lifter edited by hand never does. The difference is worked in the lift's unit, then
 * rounded: to 2.5 lb for pounds, to the equipment step for kilograms, never clamped. Straight sets copy the recorded weight verbatim. A set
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
  const step = pounds ? 2.5 : weightStep(exercise.equipment);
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
      // Straight sets (same filled-in weight) copy the recorded weight exactly; only a ramp adds the
      // difference and rounds to the lift's step. Never clamped: 2.5 stays 2.5.
      let weight: string;
      if (same(set.filledWeight, recorded.filledWeight as string)) {
        weight = recorded.weight.trim();
      } else {
        const target = Math.round((toUnit(Number(set.filledWeight)) + difference) / step) * step;
        const kg = pounds ? lbsToKg(target) : target;
        weight = String(Math.round(kg * 1e6) / 1e6);
      }
      // Filled in again, in the lift's unit. (Deleted, not blanked: the journal is saved as JSON.)
      const { shownUnit: _old, ...filled } = set;
      return { ...filled, weight, filledWeight: weight };
    }),
  };
}
