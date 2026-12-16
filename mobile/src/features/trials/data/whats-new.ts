import { capitalize } from '@trainingai/shared/format/capitalize';
import { plural } from '@trainingai/shared/format/plural';
import { daysPerWeek, type SheetProgram } from './program-sheet';
import type { ReceivedAssignment } from './trainer-models';
import { receivedFrom, receivedProgram } from './trainer-view';

/**
 * What's new in the program I was sent (#4833), trainee side only. For each program a trainer sent you, beside your
 * active program: the sessions a week of each, and which of its exercises are already in your active program and
 * which are new. Exercises are matched by the exercise's id, never by its name, so two lifts that share a name but
 * are different exercises are not one. The program read on the phone does not carry an exercise id for any program
 * (it sends the name, role and muscles), so until it does the exercise lines say "not on this phone yet" and nothing is
 * guessed from a name. Nothing is sent to the trainer; only you see this.
 */
type ExerciseLike = { exerciseName: string; exerciseId?: string | null | undefined; deletedAt?: string | null | undefined };
type SessionLike = { exercises?: readonly ExerciseLike[] | undefined; deletedAt?: string | null | undefined };
export type NewsProgram = SheetProgram & {
  userId?: string | undefined;
  sessions?: readonly (SessionLike & NonNullable<SheetProgram['sessions']>[number])[] | undefined;
};

const exercisesOf = (program: NewsProgram): ExerciseLike[] =>
  (program.sessions ?? []).filter((s) => !s.deletedAt).flatMap((s) => (s.exercises ?? []).filter((e) => !e.deletedAt));

export type ExerciseMatch =
  | { kind: 'unavailable'; total: number }
  | { kind: 'matched'; total: number; already: number; fresh: string[] };

/**
 * The received program's exercises against the active program's, by exercise id. Every exercise of both must carry
 * an id, or the answer is "unavailable": a partial match would call an exercise new that only lacked an id.
 */
export function matchExercises(received: NewsProgram, active: NewsProgram): ExerciseMatch {
  const mine = exercisesOf(received);
  const yours = exercisesOf(active);
  const total = mine.length;
  const withId = (rows: readonly ExerciseLike[]) => rows.every((row) => typeof row.exerciseId === 'string' && row.exerciseId !== '');
  if (total === 0 || yours.length === 0 || !withId(mine) || !withId(yours)) return { kind: 'unavailable', total };
  const have = new Set(yours.map((row) => row.exerciseId));
  const seen = new Set<string>();
  let already = 0;
  const fresh: string[] = [];
  for (const row of mine) {
    const id = row.exerciseId as string;
    if (seen.has(id)) continue;
    seen.add(id);
    if (have.has(id)) already += 1;
    else fresh.push(row.exerciseName);
  }
  return { kind: 'matched', total: seen.size, already, fresh };
}

export const NEW_LIST_MAX = 10;

export type NewsRow = {
  key: string;
  title: string;
  /** False while the program has not reached this phone: only a retry can help. */
  onPhone: boolean;
  lines: string[];
  spoken: string;
};

const weekText = (n: number | null) => (n === null ? 'no days a week set' : `${plural(n, 'session', 'sessions')} a week`);

export function newsRows(
  assignments: readonly ReceivedAssignment[],
  programs: readonly NewsProgram[] | undefined,
  userId: string | null,
  resolve?: (id: string) => string,
): NewsRow[] {
  const own = (programs ?? []).filter((program) => !program.userId || !userId || program.userId === userId);
  const active = own.find((program) => program.isActive === true) ?? null;
  return [...assignments]
    .sort((a, b) => Date.parse(b.assignedAt) - Date.parse(a.assignedAt))
    .map((assignment) => {
      const copy = receivedProgram(programs, assignment, userId, resolve);
      const title = `From ${receivedFrom(assignment)}, ${assignment.name}`;
      if (!copy) {
        const lines = ['Not on this phone yet.'];
        return { key: assignment.assignmentId, title, onPhone: false, lines, spoken: `${title}. ${lines.join(' ')}` };
      }
      const lines: string[] = [];
      const mine = daysPerWeek(copy);
      if (!active) {
        lines.push(`${capitalize(weekText(mine))} in this program.`);
        lines.push('You have no active program, so there is nothing to set it beside.');
      } else if (active.id === copy.id) {
        lines.push(`${capitalize(weekText(mine))}.`);
        lines.push('This is your active program.');
      } else {
        lines.push(`${capitalize(weekText(mine))} against ${weekText(daysPerWeek(active))} in your active program.`);
        const match = matchExercises(copy, active);
        if (match.kind === 'unavailable') {
          lines.push(`${plural(match.total, 'exercise', 'exercises')} in it. Which are in your active program: not on this phone yet.`);
        } else {
          lines.push(`${match.already} of ${plural(match.total, 'exercise', 'exercises')} ${match.already === 1 && match.total === 1 ? 'is' : 'are'} in your active program already.`);
          if (match.fresh.length > 0) {
            const shown = match.fresh.slice(0, NEW_LIST_MAX);
            const more = match.fresh.length - shown.length;
            lines.push(`New to you: ${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}.`);
          } else {
            lines.push('Nothing in it is new to you.');
          }
        }
      }
      return { key: assignment.assignmentId, title, onPhone: true, lines, spoken: `${title}. ${lines.join(' ')}` };
    });
}

export const NEWS_NOTE =
  'Each program is set beside your active program. Exercises are matched by the exercise itself, not its name. Sessions a week come from each program’s schedule. Only you see this; nothing goes back to your trainer.';
