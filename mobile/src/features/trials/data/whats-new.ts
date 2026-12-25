import { capitalize } from '@trainingai/shared/format/capitalize';
import { plural } from '@trainingai/shared/format/plural';
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program';
import { daysPerWeek, type SheetProgram } from './program-sheet';
import type { ReceivedAssignment } from './trainer-models';
import { receivedFrom, receivedProgram } from './trainer-view';
import { withExerciseIds, type ProgramExerciseIds } from './program-exercise-ids';

/**
 * What's new in the program I was sent (#4833), trainee side only. For each program a trainer sent you, beside your
 * active program: the sessions a week of each, and which of its exercises are already in your active program and
 * which are new. Exercises are matched by the exercise's id, never by its name, so two lifts that share a name but
 * are different exercises are not one. The program read on the phone does not carry an exercise id (it sends the name,
 * role and muscles), so the ids come from `/api/trials/program-exercise-ids` (#4835) and are attached by position; when
 * that read is missing or failed the exercise line says "not on this phone yet", with a Retry, and nothing is guessed
 * from a name. Nothing is sent to the trainer; only you see this.
 */
type ExerciseLike = { exerciseName: string; exerciseId?: string | null | undefined; deletedAt?: string | null | undefined };
type SessionLike = { exercises?: readonly ExerciseLike[] | undefined; deletedAt?: string | null | undefined };
export type NewsProgram = SheetProgram & {
  userId?: string | undefined;
  /** Which program is the oldest, so which one is in use when none is switched on. */
  createdAt?: Date | string | undefined;
  sessions?: readonly (SessionLike & NonNullable<SheetProgram['sessions']>[number])[] | undefined;
};

const exercisesOf = (program: NewsProgram): ExerciseLike[] =>
  (program.sessions ?? []).filter((s) => !s.deletedAt).flatMap((s) => (s.exercises ?? []).filter((e) => !e.deletedAt));

export type ExerciseMatch =
  | { kind: 'unavailable'; total: number; missing: boolean }
  | { kind: 'matched'; total: number; already: number; fresh: string[] };

/**
 * The received program's exercises against the active program's, by exercise id. An exercise whose id is unknown
 * (`undefined`: the id read is missing or failed, or the phone and server disagree on the session) makes the answer
 * "unavailable" with `missing` set, since a partial match would call an exercise new that only lacked an id. An
 * exercise whose id is known to be null (custom, or no library row) is never matched: it is new to you, each one
 * counted on its own.
 */
export function matchExercises(received: NewsProgram, active: NewsProgram): ExerciseMatch {
  const mine = exercisesOf(received);
  const yours = exercisesOf(active);
  const total = mine.length;
  const unknown = (rows: readonly ExerciseLike[]) => rows.some((row) => row.exerciseId === undefined || row.exerciseId === '');
  if (total === 0 || yours.length === 0 || unknown(mine) || unknown(yours)) {
    return { kind: 'unavailable', total, missing: total > 0 && yours.length > 0 };
  }
  const have = new Set(yours.map((row) => row.exerciseId).filter((id): id is string => typeof id === 'string'));
  const seen = new Set<string>();
  let counted = 0;
  let already = 0;
  const fresh: string[] = [];
  for (const row of mine) {
    const id = row.exerciseId;
    if (typeof id !== 'string') {
      counted += 1;
      fresh.push(row.exerciseName);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    counted += 1;
    if (have.has(id)) already += 1;
    else fresh.push(row.exerciseName);
  }
  return { kind: 'matched', total: counted, already, fresh };
}

export const NEW_LIST_MAX = 10;

export type NewsRow = {
  key: string;
  title: string;
  /** False while the program has not reached this phone: only a retry can help. */
  onPhone: boolean;
  /** True when the exercise match could not be made (an id read is missing or failed): a Retry can help. */
  matchMissing: boolean;
  lines: string[];
  spoken: string;
  /** The same figures as `lines`, one by one, for a screen that lays them out. Null while the program is not on the phone. */
  facts: NewsFacts | null;
};

export type NewsFacts = {
  /** Sessions a week in the program sent; null when no days are set. */
  sessions: number | null;
  /** Sessions a week in your active program; `undefined` when there is none to set it beside. */
  yours: number | null | undefined;
  /** True when this program is the active one. */
  isActive: boolean;
  /** The exercise match against the active program; null when there is nothing to match. */
  match: ExerciseMatch | null;
  /** True while an id read the match needs is still going. */
  reading: boolean;
};

const weekText = (n: number | null) => (n === null ? 'no days a week set' : `${plural(n, 'session', 'sessions')} a week`);

/**
 * The exercise ids read for each program, by program id; a program with no entry has not been read or failed. A
 * program in `reading` (passed to `newsRows`) is still being read: its line says so rather than "not on this phone yet".
 */
export type IdsByProgram = Readonly<Record<string, ProgramExerciseIds | undefined>>;

/**
 * The program ids whose exercise ids the match needs: the active program, then each received copy that is on the
 * phone and is not the active one. Nothing to read when there is no active program or nothing was received.
 */
export function idReadTargets(
  assignments: readonly ReceivedAssignment[],
  programs: readonly NewsProgram[] | undefined,
  userId: string | null,
  resolve?: (id: string) => string,
): string[] {
  const own = (programs ?? []).filter((program) => !program.userId || !userId || program.userId === userId);
  const active = resolveActiveProgram(own);
  if (!active || assignments.length === 0) return [];
  // The route knows server ids only: a program made on the phone and not yet synced carries a local id (#4846).
  const server = (id: string | undefined) => (id && resolve ? resolve(id) : id);
  const ids = [server(active.id)];
  for (const assignment of assignments) {
    const copy = receivedProgram(programs, assignment, userId, resolve);
    const id = server(copy?.id);
    if (copy && copy.id !== active.id && !ids.includes(id)) ids.push(id);
  }
  return ids.filter((id): id is string => typeof id === 'string' && id !== '');
}

export function newsRows(
  assignments: readonly ReceivedAssignment[],
  programs: readonly NewsProgram[] | undefined,
  userId: string | null,
  resolve?: (id: string) => string,
  ids: IdsByProgram = {},
  reading: ReadonlySet<string> = new Set(),
): NewsRow[] {
  const own = (programs ?? []).filter((program) => !program.userId || !userId || program.userId === userId);
  // #5199: the program in use, which after a delete is one nothing switched on.
  const found = resolveActiveProgram(own);
  // The ids are read and held under the server id (`idReadTargets`), so a phone-local id is looked up through `resolve`.
  const server = (id: string) => (resolve ? resolve(id) : id);
  const active = found && found.id ? withExerciseIds(found, ids[server(found.id)]) : found;
  return [...assignments]
    .sort((a, b) => Date.parse(b.assignedAt) - Date.parse(a.assignedAt))
    .map((assignment) => {
      const stored = receivedProgram(programs, assignment, userId, resolve);
      const copy = stored && stored.id ? withExerciseIds(stored, ids[server(stored.id)]) : stored;
      const title = `From ${receivedFrom(assignment)}, ${assignment.name}`;
      if (!copy) {
        const lines = ['Not on this phone yet.'];
        return { key: assignment.assignmentId, title, onPhone: false, matchMissing: false, lines, spoken: `${title}. ${lines.join(' ')}`, facts: null };
      }
      const lines: string[] = [];
      let matchMissing = false;
      const mine = daysPerWeek(copy);
      const facts: NewsFacts = { sessions: mine, yours: undefined, isActive: false, match: null, reading: false };
      if (!active) {
        lines.push(`${capitalize(weekText(mine))} in this program.`);
        lines.push('You have no active program, so there is nothing to set it beside.');
      } else if (active.id === copy.id) {
        lines.push(`${capitalize(weekText(mine))}.`);
        lines.push('This is your active program.');
        facts.isActive = true;
      } else {
        facts.yours = daysPerWeek(active);
        lines.push(`${capitalize(weekText(mine))} against ${weekText(daysPerWeek(active))} in your active program.`);
        const match = matchExercises(copy, active);
        facts.match = match;
        facts.reading = match.kind === 'unavailable' && (reading.has(server(copy.id ?? '')) || reading.has(server(active.id ?? '')));
        if (match.kind === 'unavailable' && facts.reading) {
          lines.push(`${plural(match.total, 'exercise', 'exercises')} in it. Which are in your active program: still reading.`);
        } else if (match.kind === 'unavailable') {
          matchMissing = match.missing;
          lines.push(`${plural(match.total, 'exercise', 'exercises')} in it. Which are in your active program: not on this phone yet.`);
        } else {
          lines.push(`${match.already} of ${plural(match.total, 'exercise', 'exercises')} ${match.total === 1 ? 'is' : 'are'} in your active program already.`);
          if (match.fresh.length > 0) {
            const shown = match.fresh.slice(0, NEW_LIST_MAX);
            const more = match.fresh.length - shown.length;
            lines.push(`New to you: ${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}.`);
          } else {
            lines.push('Nothing in it is new to you.');
          }
        }
      }
      return { key: assignment.assignmentId, title, onPhone: true, matchMissing, lines, spoken: `${title}. ${lines.join(' ')}`, facts };
    });
}

export const NEWS_NOTE =
  'Each program is set beside your active program. Exercises are matched by the exercise itself, not its name. Sessions a week come from each program’s schedule. Only you see this; nothing goes back to your trainer.';
