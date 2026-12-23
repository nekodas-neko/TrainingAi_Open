import { daysAgoText, daysBetweenDateStrs } from '@trainingai/shared/date-utils';
import type { z } from 'zod';
import { liftKey } from '../logging/preferences.ts';
import { formatSetLoad } from '../logging/targets.ts';
import type { historySchema, DayExercise } from './models.ts';

/** A lift's last set as the phone holds it. `weight` is kilograms; null when the copy has none. */
export type LastSet = { date: string; weight: number | null; reps: number };

type Sources = {
  /** Workouts in this phone's own journal. */
  journal: readonly {
    date: string;
    status: string;
    exercises: readonly { name: string; skipped: boolean; sets: readonly { weight: string; reps: string; completedAt: number | null }[] }[];
  }[];
  /** Saved day logs. */
  days: readonly { date: string; exercises: readonly Pick<DayExercise, 'name' | 'setWeights' | 'weightKg' | 'reps'>[] }[];
  /** Saved lift histories. */
  histories: readonly { name: string; entries: z.infer<typeof historySchema>['entries'] }[];
  /** The active program's lifts, which carry their last session. */
  program: readonly { name: string; lastDate?: string | null; lastWeights: number[]; lastReps?: number[] }[];
};

const dayOf = (date: string) => date.slice(0, 10).replace(/\//g, '-');

/**
 * The last set of every lift the phone knows about, from one pass over what it already holds. The newest
 * day wins; between two copies of one day the first listed does, and the journal is listed first.
 */
export function lastSets({ journal, days, histories, program }: Sources): Map<string, LastSet> {
  const out = new Map<string, LastSet>();
  const take = (name: string, date: string | null | undefined, weights: readonly number[], reps: readonly number[]) => {
    const count = reps.at(-1);
    if (!date || count === undefined || !(count > 0)) return;
    const key = liftKey(name);
    const day = dayOf(date);
    if ((out.get(key)?.date ?? '') >= day) return;
    out.set(key, { date: day, weight: weights[reps.length - 1] ?? weights.at(-1) ?? null, reps: count });
  };
  for (const workout of journal) {
    if (workout.status !== 'completed') continue;
    for (const exercise of workout.exercises) {
      const done = exercise.skipped ? [] : exercise.sets.filter((set) => set.completedAt !== null);
      take(exercise.name, workout.date, done.map((set) => Number(set.weight) || 0), done.map((set) => Number(set.reps)));
    }
  }
  for (const day of days) {
    for (const exercise of day.exercises) {
      const weights = exercise.setWeights.length ? exercise.setWeights : exercise.weightKg === null ? [] : [exercise.weightKg];
      take(exercise.name, day.date, weights, exercise.reps);
    }
  }
  for (const history of histories) {
    for (const entry of history.entries) take(history.name, entry.date, entry.weightKg, entry.reps);
  }
  for (const lift of program) take(lift.name, lift.lastDate, lift.lastWeights, lift.lastReps ?? []);
  return out;
}

/**
 * The line under a lift. `recordDay` is the day of the lift's record, null when the records list has no
 * such lift and undefined while the list has not been read. "Not logged yet" is said only when the list
 * says so; a held set older than the record is not the last one, so it is not shown. Unknown is blank,
 * which keeps the row its height.
 */
export function lastSetLine(
  last: LastSet | undefined,
  recordDay: string | null | undefined,
  lift: { exerciseType: 'weighted' | 'bodyweight'; weightUnit: 'kg' | 'lb' },
  today: string,
): string {
  if (!last) return recordDay === null ? 'Not logged yet' : '\u00a0';
  if (recordDay && recordDay > last.date) return '\u00a0';
  if (last.weight === null && lift.exerciseType === 'weighted') return '\u00a0';
  const set = formatSetLoad(lift, { weight: String(last.weight ?? 0), reps: String(last.reps) });
  // A loaded set reads "80 kg × 8"; a bare rep count keeps its word.
  const shown = set.includes('×') ? set.replace(/ reps?$/, '') : set;
  return `Last: ${shown}, ${daysAgoText(Math.max(0, daysBetweenDateStrs(last.date, today)))}`;
}
