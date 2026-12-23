import { formatTimeOfDay, localClockTimeToDate, toAestDay } from '@trainingai/shared/date-utils';
import { notEnough } from './not-enough';
import { plural } from '@trainingai/shared/format/plural';
import { median } from '@trainingai/shared/stats';
import { sessionActiveMin } from '@trainingai/shared/workout/active-duration';
import type { LiftingSession } from './shared-reads';
import { formatSessionLength, formatSessionLengthRange, spokenDurations } from '@trainingai/shared/format/units';

/**
 * How long the next planned session runs (#4816): for each program session, the median and the range of the active time
 * of its last 8 finished workouts, beside the time budget the plan holds, and the finish time for a start time the
 * person picks. A workout belongs to a program session by the program session's id, never by its name, so two
 * sessions that share a name keep their own times and a renamed one keeps its history. Active time is the span
 * less the time paused (`sessionActiveMin`, the one rule the time audit uses). Under 3 workouts there is no
 * median. The budget is shown and never edited; the minutes over it are the median less the budget.
 */
export const LENGTH_SESSIONS = 8;
export const MIN_LENGTH_SESSIONS = 3;
/** A workout longer than this was left running, not trained: it is left out and counted. */
export const MAX_SESSION_MIN = 360;

type Read = Pick<LiftingSession, 'startedAt' | 'endedAt' | 'sessionId' | 'pausedSec'>;

/** The active minutes of a finished workout, or null when it has no usable end or its length is not a real one. */
export function activeMinutes(read: Read): number | null {
  if (!read.endedAt) return null;
  const start = new Date(read.startedAt);
  const end = new Date(read.endedAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const minutes = sessionActiveMin(start, end, read.pausedSec);
  return Number.isFinite(minutes) && minutes > 0 && minutes <= MAX_SESSION_MIN ? minutes : null;
}

export type SessionLength = {
  /** The finished workouts of this program session that were counted, at most 8. */
  count: number;
  enough: boolean;
  medianMin: number | null;
  minMin: number | null;
  maxMin: number | null;
  /** The plan's time budget in minutes, or null when the session has none. */
  budgetMin: number | null;
  /** Workouts of this session, among the ones looked at, left out for having no usable length. */
  leftOut: number;
};

/** The length of one program session from the lifting read, matched by id. */
export function sessionLength(
  reads: readonly Read[],
  programSessionId: string,
  budgetMinutes?: number | null,
): SessionLength {
  const mine = reads
    .filter((read) => read.sessionId === programSessionId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const minutes: number[] = [];
  let leftOut = 0;
  for (const read of mine) {
    if (minutes.length >= LENGTH_SESSIONS) break;
    const active = activeMinutes(read);
    if (active === null) leftOut += 1;
    else minutes.push(active);
  }
  const enough = minutes.length >= MIN_LENGTH_SESSIONS;
  const budgetMin = typeof budgetMinutes === 'number' && Number.isFinite(budgetMinutes) && budgetMinutes > 0 ? Math.round(budgetMinutes) : null;
  return {
    count: minutes.length,
    enough,
    medianMin: enough ? median(minutes) : null,
    minMin: enough ? Math.min(...minutes) : null,
    maxMin: enough ? Math.max(...minutes) : null,
    budgetMin,
    leftOut,
  };
}


/** "Finish about 8:02 pm", "about 12:20 am the next day", or null when there is no start time or no median. */
export function finishText(length: SessionLength, startTime: string, today: string, timezone: string): string | null {
  if (length.medianMin === null) return null;
  const start = localClockTimeToDate(today, startTime, timezone);
  if (!start) return null;
  const end = new Date(start.getTime() + length.medianMin * 60_000);
  const next = toAestDay(end, timezone) !== toAestDay(start, timezone);
  return `${formatTimeOfDay(end, timezone)}${next ? ' the next day' : ''}`;
}

export type LengthRow = {
  key: string;
  name: string;
  /** "Last 8 sessions took 54 to 71 min (median 62 min)." or why there is none. */
  took: string;
  budget: string;
  /** "Start 7:00 pm: usual finish about 8:02 pm." or null with no median. */
  finish: string | null;
  note: string | null;
  /** The whole row for TalkBack: name, figures, budget and finish. */
  label: string;
};

export function lengthRow(
  session: { id: string; name: string; budgetMinutes?: number | null },
  reads: readonly Read[],
  startTime: string,
  today: string,
  timezone: string,
): LengthRow {
  const length = sessionLength(reads, session.id, session.budgetMinutes);
  const took = length.enough
    ? `Last ${plural(length.count, 'session', 'sessions')} took ${formatSessionLengthRange(length.minMin!, length.maxMin!).replace('–', ' to ')} (median ${formatSessionLength(length.medianMin!)}).`
    : `${notEnough('sessions', length.count, MIN_LENGTH_SESSIONS)}.`;
  const budget = length.budgetMin === null ? 'No time budget set.' : `Time budget: ${formatSessionLength(length.budgetMin)}.`;
  const finishAt = finishText(length, startTime, today, timezone);
  const finish = finishAt ? `Start ${formatTimeOfDay(localClockTimeToDate(today, startTime, timezone)!, timezone)}: usual finish about ${finishAt}.` : null;
  const note = length.leftOut > 0 ? `${plural(length.leftOut, 'session', 'sessions')} left out: no end time or a timer left running.` : null;
  return {
    key: session.id,
    name: session.name,
    took,
    budget,
    finish,
    note,
    label: [session.name, spokenDurations([took, budget, finish, note].filter(Boolean).join(' '))].join(' '),
  };
}

export const SESSION_LENGTH_NOTE =
  'Length is the time from start to finish less any time paused, over your last 8 finished workouts of the same program session, matched by the session itself and not by its name. The budget is the one in your program; it is shown, never changed.';

/** The whole minutes the usual length runs over the plan's budget, 0 when within it; null with no median or no budget. */
export function minutesOverBudget(length: SessionLength): number | null {
  if (length.medianMin === null || length.budgetMin === null) return null;
  return Math.max(0, Math.round(length.medianMin) - length.budgetMin);
}
