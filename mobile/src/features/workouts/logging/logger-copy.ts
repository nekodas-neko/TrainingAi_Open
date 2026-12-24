import { plural } from '@trainingai/shared/format/plural';
import { nextExerciseFlow } from './flow.ts';
import { formatLastSets } from './targets.ts';
import type { WorkoutExercise, WorkoutRecord } from './workout.ts';

/** The words the logger shows around skipping, kept apart from the screen so they can be tested (#4143). */
export function skipExerciseMessage(
  exerciseName: string,
  /** Where skipping lands: the next exercise, or the session hub when none is left or it is a solo exercise. */
  goesTo: 'next' | 'session',
): string {
  return `Skip ${exerciseName}? Sets you have already logged on it stay saved. ${
    goesTo === 'session' ? 'You go back to the session.' : 'You move on to the next exercise.'
  }`;
}

/** Where Skip lands for this workout, the same rule `skipExercise` applies, so the words stay true on the last exercise. */
export function skipGoesTo(workout: WorkoutRecord): 'next' | 'session' {
  return workout.soloExerciseId || nextExerciseFlow(workout).stage === 'review' ? 'session' : 'next';
}

/** "Last: 68 kg × 8, 8, 7 · 7 Dec", the same words the session screen uses (#4361). `date` is already formatted. */
export function lastSetsLine(
  exercise: Pick<WorkoutExercise, 'exerciseType' | 'weightUnit' | 'lastWeights' | 'lastReps'>,
  date: string,
): string {
  return `Last: ${formatLastSets(exercise, exercise.lastWeights, exercise.lastReps)} · ${date}`;
}

/** "Estimated 1RM: 98 kg · 75.3% of 1RM": the load as a share of the max, with a middle dot. */
export function oneRmLine(estimate: string, loadShare: number | null): string {
  return loadShare === null ? estimate : `${estimate} · ${loadShare}% of 1RM`;
}

/** True while any exercise that is still in play has a set not yet done: ending now is early, not the natural finish (#4361). */
export function setsRemain(workout: Pick<WorkoutRecord, 'exercises'> & Partial<Pick<WorkoutRecord, 'programId'>>): boolean {
  // #5102: an empty workout always has an open set waiting; finishing it is never "early".
  return workout.programId !== null && workout.exercises.some(
    (exercise) =>
      !exercise.skipped && !exercise.retired && exercise.sets.some((set) => set.completedAt === null),
  );
}

/**
 * What a screen reader says for a row of the session list. `loggedSets` is given for a lift with no
 * planned number of sets (#5102, an empty workout), which is never "completed".
 */
export function exerciseRowLabel(name: string, completed: boolean, loggedSets: number | null) {
  if (loggedSets === null) return completed ? `${name}, completed` : name;
  return loggedSets ? `${name}, ${plural(loggedSets, 'set', 'sets')} logged` : name;
}
