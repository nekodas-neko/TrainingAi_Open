import { daysBetweenDateStrs, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { BREAK_DAYS } from '@trainingai/shared/ai-periodization/training-break';
import { activeInjuredMuscles } from '@trainingai/shared/workout/injury-context';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import type { SessionPreview } from '../../workouts/catalog.ts';
import type { RecommendationModel } from './recommendation-model.ts';

// #5090: after 14 local days or more without training, Home's card asks whether today's
// session should be the lighter one. This file decides when, and says nothing whenever it cannot be
// sure of the number. The choice is a per-day marker in Home's store, so it survives a restart and
// needs no connection.

export type BreakChoice = 'lighter' | 'full';

export const BREAK_CHOICE_PREFIX = 'break-choice:';
export const breakChoiceKey = (today: string, choice: BreakChoice) =>
  `${BREAK_CHOICE_PREFIX}${today}:${choice}`;

export function breakChoiceOf(
  markers: Record<string, boolean>,
  today: string,
): BreakChoice | undefined {
  return markers[breakChoiceKey(today, 'lighter')]
    ? 'lighter'
    : markers[breakChoiceKey(today, 'full')]
      ? 'full'
      : undefined;
}

export const breakMessage = (days: number) =>
  `You haven't trained for ${days} days. A lighter first session helps you ease back in.`;

type Days = Record<string, string[]>;

export type LastWorkoutInput = {
  today: string;
  timezone: string;
  /** `completedDays` of this month's and last month's calendars; undefined while unread. */
  calendars: readonly (Days | undefined)[];
  /** Days of a workout with logged sets, by the day it started, a year back; undefined while unread. */
  startedDays: Days | undefined;
  /** The server's last completed day of each session of the active program, however old. */
  sessionDays: readonly (string | null | undefined)[];
  /** The phone's own workouts, the ones not yet uploaded among them. */
  workouts: readonly { status: string; completedAt: number | null }[];
};

const dashed = (day: string) => day.replace(/\//g, '-');

/**
 * The local day last trained, or null when it cannot be told. A finished workout was trained on the day
 * it was completed (#4610); one never finished, on the day it started if it has a logged set (#5315).
 */
export function lastTrainedDay(input: LastWorkoutInput): string | null {
  const { today, calendars, startedDays } = input;
  if (!startedDays || calendars.some((calendar) => !calendar)) {
    return null;
  }
  // The two calendars settle every finished workout since the 1st of last month.
  const lastMonth = shiftDateStr(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const covered = `${lastMonth}-01`;
  const started = Object.keys(startedDays).map(dashed);
  const days = [
    ...calendars.flatMap((calendar) =>
      Object.entries(calendar!).flatMap(([day, names]) => (names.length ? [day] : [])),
    ),
    ...input.sessionDays.filter((day): day is string => !!day),
    // A started day with no finish on it is a workout never finished (or finished after midnight,
    // and then the calendar's later day wins).
    ...started.filter((day) => day >= covered),
    ...input.workouts.flatMap((workout) =>
      workout.status === 'completed' && workout.completedAt !== null
        ? [toAestDay(new Date(workout.completedAt), input.timezone)]
        : [],
    ),
  ]
    .map(dashed)
    .filter((day) => day <= today)
    .sort();
  const last = days.at(-1);
  if (!last) {
    return null;
  }
  // Before the calendars, only this program's sessions have a completed day: training seen there
  // after it may have finished that day or the next, so the number cannot be told.
  const unsure = started.some((day) => day > last && day < covered);
  return unsure ? null : last;
}

/**
 * Whether this phone knows of a workout completed today, its own or one finished on the web or another
 * phone. Today's choice ends with it.
 */
export function trainedToday(
  input: Pick<LastWorkoutInput, 'today' | 'timezone' | 'workouts' | 'sessionDays'> & {
    /** `completedDays` of this month's calendar; undefined while unread. */
    calendar: Days | undefined;
  },
): boolean {
  const { today, timezone } = input;
  return (
    Object.entries(input.calendar ?? {}).some(
      ([day, names]) => dashed(day) === today && names.length > 0,
    ) ||
    input.sessionDays.some((day) => !!day && dashed(day) === today) ||
    input.workouts.some(
      (workout) =>
        workout.status === 'completed' &&
        workout.completedAt !== null &&
        toAestDay(new Date(workout.completedAt), timezone) === today,
    )
  );
}

export type BreakPromptInput = {
  model: RecommendationModel;
  lastDay: string | null;
  today: string;
  /** Today's check-in says sick. */
  sick: boolean;
  /** The card already carries a daily-check strip, or the illness card is up. */
  alreadyChanged: boolean;
  /** The injury records; undefined while unread. */
  injuries: Parameters<typeof activeInjuredMuscles>[0] | undefined;
};

function lightAlready(session: SessionPreview) {
  return (
    session.exercises.some((exercise) => exercise.deloaded) ||
    session.planPhase === 'deload' ||
    /deload|recovery week/i.test(`${session.phase ?? ''} ${session.phaseDetail ?? ''}`)
  );
}

/** The days to name on the card, or null when the card says nothing about a break. */
export function breakDays(input: BreakPromptInput): number | null {
  const { model, lastDay, injuries } = input;
  if (model.kind !== 'session' || model.action !== 'start' || !model.session || !lastDay || !injuries) {
    return null;
  }
  const { session } = model;
  // A baseline has no lighter version, and one card says one thing.
  if (session.isBaseline || lightAlready(session) || input.sick || input.alreadyChanged) {
    return null;
  }
  const injured = new Set(activeInjuredMuscles(injuries).map(normalizeMuscle));
  if (
    session.exercises.some((exercise) =>
      [
        ...exercise.muscles,
        ...(exercise.mainMuscles ?? []),
        ...(exercise.secondaryMuscles ?? []),
      ].some((muscle) => injured.has(normalizeMuscle(muscle))),
    )
  ) {
    return null;
  }
  const days = daysBetweenDateStrs(lastDay, input.today);
  return days >= BREAK_DAYS ? days : null;
}
