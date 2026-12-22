import { oneRmLabel } from '@trainingai/shared/1rm';

/**
 * What a screen reader says for the Strength Trend chart: the lift's name with what is measured,
 * and the unit after each reading (reps for a rep max, else the lift's own kg or lb), so a reading
 * is never a bare number (#4436).
 */
export function strengthChartAccessibility(
  name: string,
  exerciseType: string | null | undefined,
  weightUnit: 'kg' | 'lb',
) {
  const bodyweight = oneRmLabel(exerciseType) === 'Rep Max';
  return {
    label: `${name}, ${oneRmLabel(exerciseType)}`,
    unit: bodyweight ? 'reps' : weightUnit,
  };
}
