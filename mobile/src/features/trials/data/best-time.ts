import { DEFAULT_TZ, formatMinutesOfDay, msToHHMMInTz, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { aboveUsual, bpm, figureText, withheldLine } from './group-text';
import { LIFTING_DAYS, type LiftingSession } from './readiness-lifts';

/**
 * When do I train best? (#4738) The completed sessions of the last 180 days grouped by the time of day they
 * started in the person's own time zone (morning before 11:00, midday 11:00 to 16:00, evening from 16:00, the
 * clock read by `msToHHMMInTz`), and separately by weekday, Monday first. Per group: the sessions, the average
 * session strength as mean percent of the person's own baseline and the average set heart rate where recorded.
 * It reads the same sessions as the readiness trial (`/api/trials/lifting-sessions`). Association only: it says
 * what happened, not what causes it, and advises nothing.
 */
export const TIMES = ['morning', 'midday', 'evening'] as const;
export type TimeOfDay = (typeof TIMES)[number];
export const MORNING_END_MIN = 11 * 60;
export const MIDDAY_END_MIN = 16 * 60;
/** The cut-off times in the app's one clock form ("11:00 am"), from the same minutes `timeOfDay` uses. */
export const BOUNDARY_TEXT = `morning before ${formatMinutesOfDay(MORNING_END_MIN)}, midday ${formatMinutesOfDay(MORNING_END_MIN)} to ${formatMinutesOfDay(MIDDAY_END_MIN)}, evening from ${formatMinutesOfDay(MIDDAY_END_MIN)}`;
export const TIME_LABEL: Record<TimeOfDay, string> = {
  morning: `Morning, before ${formatMinutesOfDay(MORNING_END_MIN)}`,
  midday: `Midday, ${formatMinutesOfDay(MORNING_END_MIN)} to ${formatMinutesOfDay(MIDDAY_END_MIN)}`,
  evening: `Evening, from ${formatMinutesOfDay(MIDDAY_END_MIN)}`,
};

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
type Metric = 'strength' | 'hr';

/** Minutes after local midnight an instant falls at, in `timezone`; null for an unreadable instant. */
export function minuteOfDay(startedAt: string, timezone: string): number | null {
  if (Number.isNaN(new Date(startedAt).getTime())) return null;
  const [h, m] = msToHHMMInTz(startedAt, timezone).split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

export function timeOfDay(minute: number): TimeOfDay {
  return minute < MORNING_END_MIN ? 'morning' : minute < MIDDAY_END_MIN ? 'midday' : 'evening';
}

/** Monday first, by the calendar date alone. */
export function weekdayOf(date: string): Weekday {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return WEEKDAYS[(dow + 6) % 7];
}

export type BestTime = {
  byTime: GroupResult<TimeOfDay, Metric>[];
  byWeekday: GroupResult<Weekday, Metric>[];
  sessions: number;
};

export function bestTime(sessions: readonly LiftingSession[], today: string, timezone: string | undefined): BestTime {
  const tz = timezone ?? DEFAULT_TZ;
  const from = shiftDateStr(today, -LIFTING_DAYS);
  const time: { group: TimeOfDay; values: Record<Metric, number | null> }[] = [];
  const day: { group: Weekday; values: Record<Metric, number | null> }[] = [];
  for (const s of sessions) {
    const date = normalizeDateParamIso(s.date);
    const minute = minuteOfDay(s.startedAt, tz);
    if (!date || date < from || date > today || minute === null) continue;
    const values = { strength: s.strengthPct, hr: s.avgSetHr };
    time.push({ group: timeOfDay(minute), values });
    day.push({ group: weekdayOf(date), values });
  }
  const metrics = ['strength', 'hr'] as const;
  return {
    byTime: groupedComparison(time, TIMES, metrics),
    byWeekday: groupedComparison(day, WEEKDAYS, metrics),
    sessions: time.length,
  };
}

/** One group read whole, for the screen and for TalkBack. */
export function groupLines(title: string, g: GroupResult<string, Metric>): { title: string; lines: string[]; label: string } {
  if (!g.enough) {
    const lines = [withheldLine(g.days, 'sessions')];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const lines = [
    `Lifts: ${figureText(g.metrics.strength, ['session', 'sessions'], aboveUsual)}`,
    `Average set heart rate: ${figureText(g.metrics.hr, ['session', 'sessions'], bpm)}`,
  ];
  return { title, lines, label: `${title}, ${plural(g.days, 'session', 'sessions')}. ${lines.join('. ')}.` };
}

export const CAUSE_LINE = 'This shows what happened, not what causes it.';
