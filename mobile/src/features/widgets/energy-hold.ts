import { HELD_COPY_MS } from '../workouts/data/WorkoutResources.ts';
import { isMarked } from '../../core/sync/marked-answer.ts';
import { budgetEnergyModel, nutritionEnergyModel } from '../nutrition/data/energy-model.ts';

/**
 * #4547. What the home-screen widget is given from the day's energy-balance answer. A marked answer (the
 * server lost a read) carries a lower budget and lower macro targets; the widget writes whatever it is
 * given, so it must not replace its last good figures with those. Within half an hour of when the server
 * gave the last good answer of the same day it keeps writing that one; with none held, or past that, a
 * marked answer is not used at all and the macro targets are withheld too (`withheld`), so the widget
 * never shows a third set of numbers that neither the app nor the good answer has.
 *
 * The hold is aged from the answer's own time (`answerAt`: when the server answered it, or when the saved
 * copy was taken), never from when the widget first saw it, so a six-hour-old saved answer is not held.
 */
export type HeldEnergy<T> = { good: T; date: string; at: number } | null;

export function energyForWidget<T extends { date: string }>(
  held: HeldEnergy<T>,
  answer: T | null,
  answerAt: number | null,
  today: string,
  now: number,
): { use: T | null; held: HeldEnergy<T>; withheld: boolean } {
  const sameDay = held?.date === today ? held : null;
  if (!answer || answer.date !== today) return { use: null, held: sameDay, withheld: false };
  if (!isMarked(answer)) {
    // An answer with no usable time is shown but not held: taking `now` instead would give a new held
    // time on every render, and a hook re-rendering on a ticking clock would never settle.
    if (answerAt === null || !Number.isFinite(answerAt)) return { use: answer, held: null, withheld: false };
    return { use: answer, held: { good: answer, date: today, at: answerAt }, withheld: false };
  }
  const age = sameDay ? now - sameDay.at : -1;
  if (sameDay && age >= 0 && age <= HELD_COPY_MS) return { use: sameDay.good, held: sameDay, withheld: false };
  return { use: null, held: sameDay, withheld: true };
}

/** #4580: gives an answer that has no date of its own (readiness, battery) the date this hold keys on. */
export const heldWrap = <T extends object>(answer: T | null, today: string) =>
  answer ? { date: today, degraded: (answer as { degraded?: string[] }).degraded, answer } : null;

/** Milliseconds until a held answer stops being held; null when nothing is held. */
export function heldExpiresIn<T>(held: HeldEnergy<T>, now: number): number | null {
  return held ? Math.max(0, held.at + HELD_COPY_MS + 1 - now) : null;
}

type Totals = { calories: number; proteinG: number; carbsG: number; fatG: number };
type MacroTargets = { proteinG?: number | null; carbsG?: number | null; fatG?: number | null };
type WidgetEnergyAnswer = { balance?: { budgetKcal?: number | null } | null; macroTargets?: { scaled?: MacroTargets | null } | null };

/**
 * The two energy models the widget writes, from the answer it is given. With a marked answer and nothing
 * held (`withheld`) the macro targets are not loaded either: neither the stored targets nor the answer's
 * scaled ones, which would be a third set of numbers the app does not show.
 */
export function widgetEnergyModels(input: {
  totals: Totals | null | undefined;
  recordedIntake: number | null | undefined;
  targets: MacroTargets;
  energy: WidgetEnergyAnswer | null;
  withheld: boolean;
}) {
  const budgetKcal = input.energy?.balance?.budgetKcal;
  return {
    budget: budgetEnergyModel({ totals: input.totals, recordedIntake: input.recordedIntake, budgetKcal }),
    energy: nutritionEnergyModel({
      totals: input.totals,
      recordedIntake: input.recordedIntake,
      budgetKcal,
      targets: input.withheld ? {} : input.targets,
      scaledTargets: input.withheld ? null : input.energy?.macroTargets?.scaled,
    }),
  };
}
