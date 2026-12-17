import { plural } from '@trainingai/shared/format/plural';
import { ASSIGN_LIMITS, AssignedExerciseSchema } from '@trainingai/shared/validation/trainer';
import type { SavedProgram } from '../../workouts/data/models.ts';
import { assignable } from './trainer-assign.ts';

/**
 * Before you send (#4840): what the assign route will change or drop from one of your own programs, listed
 * before anything is sent. It asks the route's own pieces, never a second copy of a limit: the muscle labels go
 * through the exercise schema's own `muscleGroups` rule (which uses `isKnownMuscle`), and the ceilings are the
 * route's `ASSIGN_LIMITS`. It blocks nothing and gives no advice, and it reads only your own program on this phone.
 */
export type SendCheck = {
  /** Sessions in the program as built. */
  sessions: number;
  /** One plain sentence per thing that changes or is dropped, then that it arrives switched off. */
  lines: string[];
  /** The labels dropped, once each, in the order met. */
  droppedLabels: string[];
};

const muscleRule = AssignedExerciseSchema.shape.muscleGroups;

/** The labels the route keeps for a label list, asked of its own rule. */
const keptLabels = (labels: readonly string[]): string[] => {
  const kept = muscleRule.safeParse([...labels]);
  return kept.success && kept.data ? kept.data : [];
};

/** A label the route would drop: asked of the route's own rule on that label alone, so a repeat never hides it. */
const isDropped = (label: string) => keptLabels([label]).length === 0;

const quote = (label: string) => `‘${label.trim()}’`;

/** The labels as a short list: up to three, then how many more. */
const labelList = (labels: readonly string[]) => {
  const shown = labels.slice(0, 3).map(quote).join(', ');
  const more = labels.length - 3;
  return more > 0 ? `${shown} and ${plural(more, 'more', 'more')}` : shown;
};

export const SWITCHED_OFF_LINE = 'The program arrives switched off.';
export const NOTHING_DROPPED_LINE = 'Nothing is dropped on send.';

/** What sending this program will change or drop, in words. */
export function sendCheck(program: SavedProgram): SendCheck {
  const sessions = program.sessions;
  const exercises = sessions.flatMap((session) => session.exercises ?? []);
  const lines: string[] = [];

  const dropped: string[] = [];
  let exercisesWithDrops = 0;
  // A muscle list over the route's own ceilings does not lose a label: the route refuses the whole send.
  const refusedLists = exercises.filter(
    (exercise) =>
      (exercise.muscleGroups ?? []).length > ASSIGN_LIMITS.maxMuscleLabels ||
      (exercise.muscleGroups ?? []).some((label) => label.length > ASSIGN_LIMITS.maxMuscleLabelChars),
  ).length;
  for (const exercise of exercises) {
    const labels = exercise.muscleGroups ?? [];
    if (labels.length > ASSIGN_LIMITS.maxMuscleLabels) continue;
    const gone = labels.filter((label) => label.length <= ASSIGN_LIMITS.maxMuscleLabelChars && isDropped(label));
    if (gone.length === 0) continue;
    exercisesWithDrops += 1;
    for (const label of gone) if (!dropped.some((seen) => seen.trim().toLowerCase() === label.trim().toLowerCase())) dropped.push(label);
  }

  const over = {
    sessions: sessions.length > ASSIGN_LIMITS.maxSessions,
    exercises: sessions.filter((session) => (session.exercises ?? []).length > ASSIGN_LIMITS.maxExercisesPerSession).length,
    budgets: sessions.filter((session) => (session.timeBudgetMinutes ?? 0) > ASSIGN_LIMITS.maxTimeBudgetMinutes).length,
  };
  if (refusedLists > 0) {
    lines.push(
      `${plural(refusedLists, 'exercise has', 'exercises have')} a muscle list over the limit (more than ${ASSIGN_LIMITS.maxMuscleLabels} labels, or a label over ${ASSIGN_LIMITS.maxMuscleLabelChars} characters), so the whole send would be refused.`,
    );
  }
  if (sessions.length === 0) lines.push('It has no sessions, so the whole send would be refused.');
  if (over.sessions) lines.push(`It has ${plural(sessions.length, 'session', 'sessions')}; the most one program can send is ${ASSIGN_LIMITS.maxSessions}, so the whole send would be refused.`);
  if (over.exercises > 0) {
    lines.push(`${plural(over.exercises, 'session has', 'sessions have')} more than ${ASSIGN_LIMITS.maxExercisesPerSession} exercises, the most one session can send, so the whole send would be refused.`);
  }
  if (over.budgets > 0) {
    lines.push(`${plural(over.budgets, 'session has', 'sessions have')} a time budget over ${ASSIGN_LIMITS.maxTimeBudgetMinutes} minutes, the most one session can send, so the whole send would be refused.`);
  }

  if (dropped.length > 0) {
    lines.push(
      `${plural(exercisesWithDrops, 'exercise has', 'exercises have')} muscle labels the app does not know (${labelList(dropped)}), dropped on send.`,
    );
  }
  const empty = sessions.filter((session) => (session.exercises ?? []).length === 0).length;
  if (empty > 0 && sessions.length > 0) lines.push(`${plural(empty, 'session has', 'sessions have')} no exercises.`);
  const noRole = exercises.filter((exercise) => !exercise.exerciseRole).length;
  if (noRole > 0) lines.push(`${plural(noRole, 'exercise has', 'exercises have')} no role.`);
  const noBudget = sessions.filter((session) => !session.timeBudgetMinutes).length;
  if (noBudget > 0) lines.push(`${plural(noBudget, 'session has', 'sessions have')} no time budget.`);

  const overLimit = refusedLists > 0 || sessions.length === 0 || over.sessions || over.exercises > 0 || over.budgets > 0;
  // The limits above name the common causes; the route's whole schema (`assignable`, the one the assign
  // screen uses) is the last word, so a blank or over-long name, too many schedule days or a position over
  // the ceiling are caught too, and a program it refuses is never called fine.
  const verdict = assignable(program);
  if (!verdict.ok && !overLimit) lines.push(`The whole send would be refused: ${verdict.reason.charAt(0).toLowerCase()}${verdict.reason.slice(1)}`);
  if (dropped.length === 0 && !overLimit && verdict.ok) lines.unshift(NOTHING_DROPPED_LINE);
  lines.push(SWITCHED_OFF_LINE);
  return { sessions: sessions.length, lines, droppedLabels: dropped };
}

/** Said when the person has no program of their own to check. */
export const NO_PROGRAMS_LINE = 'You have no programs of your own yet, so there is nothing to check.';

/** Said under the picker: what is read, and that nothing is sent. */
export const CHECK_NOTE =
  'Only your own program, read on this phone. Nothing about a trainee is read, and nothing here sends anything. The limits are the ones the send uses.';
