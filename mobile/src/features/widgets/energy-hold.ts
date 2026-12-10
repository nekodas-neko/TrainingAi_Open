import { HELD_COPY_MS } from '../workouts/data/WorkoutResources.ts';
import { isMarked } from '../../core/sync/marked-answer.ts';

/**
 * #4547. What the home-screen widget is given from the day's energy-balance answer. A marked answer (the
 * server lost a read) carries a lower budget and lower macro targets; the widget writes whatever it is
 * given, so it must not replace its last good figures with those. Within half an hour of the last good
 * answer of the same day it keeps writing that one; with none held, or past that, a marked answer is not
 * used at all, which is how the widget already reads before the answer has loaded (never a lowered number).
 */
export type HeldEnergy<T> = { good: T; date: string; at: number } | null;

export function energyForWidget<T extends { date: string }>(
  held: HeldEnergy<T>,
  answer: T | null,
  today: string,
  now: number,
): { use: T | null; held: HeldEnergy<T> } {
  if (!answer || answer.date !== today) return { use: null, held: held?.date === today ? held : null };
  if (!isMarked(answer)) return { use: answer, held: { good: answer, date: today, at: now } };
  const age = held ? now - held.at : -1;
  if (held && held.date === today && age >= 0 && age <= HELD_COPY_MS) return { use: held.good, held };
  return { use: null, held: held?.date === today ? held : null };
}
