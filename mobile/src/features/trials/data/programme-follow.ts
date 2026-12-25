import { z } from 'zod';
import { daysBetweenDateStrs, formatDateDisplay, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program';
import { getScheduledSessionsPerWeekFor } from '@trainingai/shared/schedule-utils';
import type { ReceivedAssignment } from './trainer-models.ts';
import { assignedDay, receivedFrom, receivedProgram } from './trainer-view.ts';

/**
 * Trainer programme follow-through, trainee side only (#4795, #4796). For each programme a trainer sent you: when
 * it arrived, whether it is on and, once it is on, the sessions you finished against it in each local week since,
 * set against the programme's own schedule ("9 of 12 scheduled sessions done"). The sessions come from
 * `/api/trials/program-sessions`, which answers your own finished workouts with their programme id only; nothing
 * here is added for a trainer to see.
 */
export const WINDOW_DAYS = 120;

export const programSessionsSpec = {
  path: '/api/trials/program-sessions',
  query: { days: String(WINDOW_DAYS) },
  ttl: 300_000,
  // Held in memory, never saved on the phone: it goes when the trial is switched off.
  cache: () => false,
  schema: z.object({
    sessions: z.array(z.object({ date: z.string(), programId: z.string(), programSessionId: z.string() })),
  }),
};
export type FinishedSession = z.infer<typeof programSessionsSpec.schema>['sessions'][number];

type ScheduleLike = { type: 'weekly' | 'rotation'; restAfterN?: number | null | undefined; days?: readonly { dayOfWeek: number }[] | null | undefined };
type ProgramLike = {
  id?: string | undefined;
  userId?: string | undefined;
  isActive?: boolean | undefined;
  createdAt?: Date | string | null | undefined;
  deletedAt?: string | null | undefined;
  startedAt?: string | null | undefined;
  schedule?: ScheduleLike | null | undefined;
};

export type WeekLine = {
  /** The Monday that starts the week. */
  weekStart: string;
  done: number;
  /** Scheduled sessions that week, or null when the program has no schedule on this phone. */
  scheduled: number | null;
  /** The week not over yet: listed, but not in the total. */
  current: boolean;
  /** "Week of 14 Dec: 2 of 3". */
  text: string;
};

export type FollowRow = {
  key: string;
  /** "From Sam, 4-week strength". */
  title: string;
  /** "Sent 3 days ago, active." */
  line: string;
  /** "9 of 12 scheduled sessions done", once the program is on and its weeks have been counted. */
  summary: string | null;
  /** The weeks since it was made active, oldest first. Empty when it is not counted. */
  weeks: WeekLine[];
  /** What TalkBack reads for the row. */
  spoken: string;
  active: boolean;
  /** #5199: in use here without being switched on, because the program that was has been deleted. */
  inUseOnly: boolean;
};

export const sentWhen = (sentDay: string, today: string): string => {
  const days = daysBetweenDateStrs(sentDay, today);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
};

const dayOf = (raw: string | null | undefined): string | null => (raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Scheduled sessions in a week the program was already running at `fromDow` (0 = Monday) of: the whole week when it started on the Monday. */
export function scheduledInWeek(schedule: ScheduleLike, fromDow: number): number {
  const perWeek = getScheduledSessionsPerWeekFor(schedule);
  if (fromDow <= 0) return perWeek;
  if (schedule.type === 'weekly' && schedule.days) return schedule.days.filter((d) => d.dayOfWeek >= fromDow).length;
  return Math.ceil((perWeek * (7 - fromDow)) / 7);
}

/**
 * The weeks from the local Monday on or before `since` to this week, each with the sessions finished against the
 * program in it and what its schedule asked of that week. The first week counts only the days from `since` on.
 * The week in progress is listed but is not in the total, so a week still being lived never reads as behind.
 */
export function followWeeks(
  sessions: readonly FinishedSession[],
  programIds: ReadonlySet<string>,
  schedule: ScheduleLike | null | undefined,
  since: string,
  today: string,
): { weeks: WeekLine[]; done: number; scheduled: number | null } {
  const thisWeek = weekStartForDay(today);
  const done = new Map<string, number>();
  for (const s of sessions) {
    const day = dayOf(s.date);
    if (!day || day < since || day > today || !programIds.has(s.programId)) continue;
    const week = weekStartForDay(day);
    done.set(week, (done.get(week) ?? 0) + 1);
  }
  const firstWeek = weekStartForDay(since);
  const fromDow = daysBetweenDateStrs(firstWeek, since);
  const weeks: WeekLine[] = [];
  let totalDone = 0;
  let totalScheduled = 0;
  for (let week = firstWeek; week <= thisWeek; week = shiftDateStr(week, 7)) {
    const n = done.get(week) ?? 0;
    const scheduled = schedule ? scheduledInWeek(schedule, week === firstWeek ? fromDow : 0) : null;
    const current = week === thisWeek;
    const label = `Week of ${formatDateDisplay(week, 'short')}`;
    weeks.push({
      weekStart: week,
      done: n,
      scheduled,
      current,
      text: `${label}: ${scheduled === null ? plural(n, 'session', 'sessions') : `${n} of ${scheduled}`}${current ? ' so far' : ''}`,
    });
    if (!current) {
      totalDone += n;
      totalScheduled += scheduled ?? 0;
    }
  }
  const counted = weeks.filter((w) => !w.current);
  return { weeks, done: totalDone, scheduled: schedule && counted.length > 0 ? totalScheduled : null };
}

/** How many week lines a program shows: the latest ones, the week in progress included. */
export const WEEKS_SHOWN = 6;

/** The first local day a session was finished against the program, on or after `floor`, or null. */
export function firstSessionDay(
  sessions: readonly FinishedSession[],
  programIds: ReadonlySet<string>,
  floor: string,
  today: string,
): string | null {
  let first: string | null = null;
  for (const s of sessions) {
    const day = dayOf(s.date);
    if (!day || day < floor || day > today || !programIds.has(s.programId)) continue;
    if (first === null || day < first) first = day;
  }
  return first;
}

/**
 * The rows, newest sent first. A programme is on when the server says so or the phone's own copy does. When the caller
 * knows which of the two is newer (`phoneNewer`), that one alone is believed. A copy the phone is using with nothing
 * switched on is active whichever is newer: the server's answer only says what was switched on.
 */
export function followRows(
  assignments: readonly ReceivedAssignment[],
  programs: readonly ProgramLike[] | undefined,
  userId: string | null,
  timezone: string | undefined,
  today: string,
  resolve?: (id: string) => string,
  sessions?: readonly FinishedSession[],
  phoneNewer?: boolean,
): FollowRow[] {
  const windowStart = shiftDateStr(today, -WINDOW_DAYS);
  const inUse = resolveActiveProgram((programs ?? []).filter((p) => !p.userId || !userId || p.userId === userId));
  return [...assignments]
    .sort((a, b) => Date.parse(b.assignedAt) - Date.parse(a.assignedAt))
    .map((assignment) => {
      const copy = receivedProgram(programs, assignment, userId, resolve);
      const inUseOnly = !!copy && copy.id === inUse?.id && copy.isActive !== true;
      const onPhone = copy?.isActive === true || inUseOnly;
      const active = !copy || phoneNewer === undefined ? assignment.isActive || onPhone : phoneNewer ? onPhone : assignment.isActive || inUseOnly;
      const sentDay = assignedDay(assignment.assignedAt, timezone);
      const sent = sentWhen(sentDay, today);
      const title = `From ${receivedFrom(assignment)}, ${assignment.name}`;
      const line = `Sent ${sent}, ${active ? 'active' : 'not active'}.`;
      let weeks: WeekLine[] = [];
      let summary: string | null = null;
      // A program never made active shows arrival only; so does one whose sessions have not been read.
      if (active && sessions && copy) {
        const ids = new Set([assignment.programId, resolve ? resolve(assignment.programId) : assignment.programId, copy.id ?? '']);
        // Nothing records the day a program was switched on (#4815: `startedAt` is a phase setting, not an
        // activation date), so counting starts at the first session finished against it, never before it
        // arrived or the read's window.
        const floor = sentDay > windowStart ? sentDay : windowStart;
        const first = firstSessionDay(sessions, ids, floor, today);
        if (first === null) {
          summary = 'No sessions finished against it yet';
        } else {
          const counted = followWeeks(sessions, ids, copy.schedule, first, today);
          // The total covers every week; the list shows the latest few, so a long program stays readable.
          weeks = counted.weeks.slice(-WEEKS_SHOWN);
          summary =
            counted.scheduled === null
              ? null
              : `${counted.done} of ${plural(counted.scheduled, 'scheduled session', 'scheduled sessions')} done since your first session`;
        }
      }
      const spoken = [`${title}.`, line, summary ? `${summary}.` : null, ...weeks.map((w) => `${w.text}.`)].filter(Boolean).join(' ');
      return { key: assignment.assignmentId, title, line, summary, weeks, spoken, active, inUseOnly };
    });
}

/** Said under the list, so nobody reads a missing count as zero sessions done. */
export const FOLLOW_NOTE =
  'Sessions are counted per week from your first session of a program, against its own schedule; the week in progress is not in the total, and the latest six weeks are listed. A session counts on the day it finished. A program that is not active shows arrival only. Only you see this.';
