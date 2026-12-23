import { daysBetweenDateStrs, normalizeDateParamIso, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { WEEKDAYS } from './best-time';
import type { LiftingSession } from './shared-reads';
import type { ReceivedAssignment } from './trainer-models';
import { receivedFrom, receivedProgram } from './trainer-view';

/**
 * Week fit of a program I was sent (#4852), trainee side only. For each program a trainer sent you, a 7-day strip: the
 * weekdays the program schedules, against the weekdays you actually trained in the last 4 whole weeks. It gives no
 * verdict and changes nothing. The weekdays are the program's own `schedule.days` as the phone holds them (0 is
 * Monday); when the phone does not hold them, or the program rotates, it says so and never guesses. The days you
 * trained are the local days of your finished lifting sessions from the shared read, cut by whole local Mondays from
 * `todayInTz`, so a clock change in the window moves nothing.
 */
export const FIT_WEEKS = 4;

export const SHORT_DAYS = WEEKDAYS.map((day) => day.slice(0, 3));

type ScheduleLike = { type: 'weekly' | 'rotation'; days?: readonly { dayOfWeek: number }[] | null | undefined };
type ProgramLike = { id?: string | undefined; userId?: string | undefined; schedule?: ScheduleLike | null | undefined };

/** The weekdays a program schedules: its ticked days, a rotation (no fixed weekdays), or nothing the phone holds. */
export type Scheduled = { kind: 'days'; days: number[] } | { kind: 'rotation' } | { kind: 'none' };

export function scheduledWeekdays(schedule: ScheduleLike | null | undefined): Scheduled {
  if (!schedule) return { kind: 'none' };
  if (schedule.type === 'rotation') return { kind: 'rotation' };
  const raw = (schedule.days ?? []).map((d) => d.dayOfWeek);
  // A damaged entry makes the whole schedule unknown: a day dropped would read as a day the program does not ask for.
  if (raw.length === 0 || raw.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) return { kind: 'none' };
  return { kind: 'days', days: [...new Set(raw)].sort((a, b) => a - b) };
}

/** The local Monday to Sunday span of the 4 whole weeks before this one. */
export function fitWindow(today: string): { from: string; to: string } {
  const thisWeek = weekStartForDay(today);
  return { from: shiftDateStr(thisWeek, -7 * FIT_WEEKS), to: shiftDateStr(thisWeek, -1) };
}

/** 0 is Monday. */
const weekdayOf = (day: string) => daysBetweenDateStrs(weekStartForDay(day), day);

export type Trained = {
  /** For each weekday (Monday first), in how many of the 4 weeks you trained on it. A weekday with two sessions counts once. */
  weeks: number[];
  /** Finished sessions in the window. */
  sessions: number;
};

export function trainedWeekdays(sessions: readonly Pick<LiftingSession, 'date'>[], today: string): Trained {
  const { from, to } = fitWindow(today);
  const seen = new Set<string>();
  const weeks = [0, 0, 0, 0, 0, 0, 0];
  let count = 0;
  for (const s of sessions) {
    const day = normalizeDateParamIso(s.date);
    if (!day || day < from || day > to) continue;
    count += 1;
    if (seen.has(day)) continue;
    seen.add(day);
    weeks[weekdayOf(day)] += 1;
  }
  return { weeks, sessions: count };
}

export type FitCell = { day: string; scheduled: boolean; weeks: number };
export type FitRow = {
  key: string;
  /** "From Sam, 4-week strength". */
  title: string;
  /** False while the program has not reached the phone. */
  onPhone: boolean;
  /** The 7 weekdays, Monday first; empty when the program is not on the phone. */
  cells: FitCell[];
  /** "Program: Mon, Tue, Thu, Fri." or why there are no weekdays. */
  programLine: string;
  /** "You trained: Mon 4, Wed 3, Fri 1 (of 4 weeks)." or that you did not. Null while the workouts have not been read. */
  trainedLine: string | null;
  /** What TalkBack reads for the row: the whole strip as sentences. */
  spoken: string;
};

const list = (names: readonly string[]) => names.join(', ');

export function programLine(scheduled: Scheduled): string {
  if (scheduled.kind === 'days') return `Program: ${list(scheduled.days.map((d) => SHORT_DAYS[d]!))}.`;
  if (scheduled.kind === 'rotation') return 'Program: no set weekdays; it runs in a rotation.';
  return 'Program: no weekdays are set on this phone.';
}

export function trainedLine(trained: Trained): string {
  if (trained.sessions === 0) return `You trained: no finished sessions in the last ${FIT_WEEKS} whole weeks.`;
  const parts = trained.weeks.flatMap((n, d) => (n > 0 ? [`${SHORT_DAYS[d]} ${n}`] : []));
  return `You trained: ${list(parts)} (of ${FIT_WEEKS} weeks).`;
}

/**
 * One row for each received program, newest sent first. `trained` is null while your finished sessions have not been
 * read (or the read failed): the row then shows the program's weekdays alone and no count.
 */
export function fitRows(
  assignments: readonly ReceivedAssignment[],
  programs: readonly ProgramLike[] | undefined,
  userId: string | null,
  trained: Trained | null,
  resolve?: (id: string) => string,
): FitRow[] {
  return [...assignments]
    .sort((a, b) => Date.parse(b.assignedAt) - Date.parse(a.assignedAt))
    .map((assignment) => {
      const title = `From ${receivedFrom(assignment)}, ${assignment.name}`;
      const copy = receivedProgram(programs, assignment, userId, resolve);
      if (!copy) {
        return { key: assignment.assignmentId, title, onPhone: false, cells: [], programLine: 'Not on this phone yet.', trainedLine: null, spoken: `${title}. Not on this phone yet.` };
      }
      const scheduled = scheduledWeekdays(copy.schedule);
      const days = scheduled.kind === 'days' ? scheduled.days : [];
      const cells = SHORT_DAYS.map((day, d) => ({ day, scheduled: days.includes(d), weeks: trained?.weeks[d] ?? 0 }));
      const line = programLine(scheduled);
      const mine = trained ? trainedLine(trained) : null;
      return { key: assignment.assignmentId, title, onPhone: true, cells, programLine: line, trainedLine: mine, spoken: [`${title}.`, line, mine].filter(Boolean).join(' ') };
    });
}

/** A scheduled weekday you trained on in this many of the 4 weeks or more is one you train. */
export const USUAL_WEEKS = 2;

export type FitGroup = { key: 'train' | 'rarely'; days: string; verdict: string; spoken: string };

/**
 * The program's scheduled weekdays in two groups: those you train (at least `USUAL_WEEKS` of the last 4 weeks) and
 * those you rarely do. A group with no day is left out.
 */
export function fitGroups(cells: readonly FitCell[]): FitGroup[] {
  const scheduled = cells.filter((cell) => cell.scheduled);
  const groups = [
    { key: 'train' as const, verdict: 'You train these', cells: scheduled.filter((cell) => cell.weeks >= USUAL_WEEKS) },
    { key: 'rarely' as const, verdict: 'You rarely train', cells: scheduled.filter((cell) => cell.weeks < USUAL_WEEKS) },
  ];
  return groups.flatMap((group) => {
    if (group.cells.length === 0) return [];
    const days = list(group.cells.map((cell) => cell.day));
    return [{ key: group.key, days, verdict: group.verdict, spoken: `${days}: ${group.verdict.toLowerCase()}.` }];
  });
}

/** The words for one cell of the strip: "Mon: in the program, trained 4 of 4 weeks". */
export function cellLabel(cell: FitCell, counted: boolean): string {
  const parts = [cell.scheduled ? 'in the program' : 'not in the program'];
  if (counted) parts.push(cell.weeks === 0 ? 'not trained' : `trained ${plural(cell.weeks, 'week', 'weeks')} of ${FIT_WEEKS}`);
  return `${cell.day}: ${parts.join(', ')}`;
}

export const FIT_NOTE = `The strip sets the weekdays the program schedules beside the weekdays you finished a session on in the last ${FIT_WEEKS} whole weeks (Monday to Sunday, this week left out). A weekday counts once a week however many sessions you did. It is a comparison, not a verdict. Only you see this.`;
