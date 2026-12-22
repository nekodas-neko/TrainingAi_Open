import { z } from 'zod';
import { DEFAULT_TZ, formatDateDisplay, formatTimeOfDay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { median } from '@trainingai/shared/stats';
import { withheldText } from './group-text';
import type { CountedRow } from './shared-reads';

/**
 * Meals around training (#4804): over the last 30 days of lifting sessions that fall on a counted food day (a day
 * the food log was marked complete), the median minutes from the last food to the session start, the median
 * minutes from the session end to the next food, and the median protein eaten in the 3 hours after, each with how
 * many sessions it rests on, and the sessions as a list. `/api/trials/meal-sessions` pairs each session with the
 * food eaten around it, in the database: times are the eaten time (`resolveEatenAt`), never when a row was made,
 * and only totals per session reach the phone. A food counts as the last or next food only within 12 hours, so a
 * session with no food that close has no figure for it and is counted in that figure's n, not in the other's. A
 * session with a backfilled food around it, or longer than 6 hours (a timer left running), is left out and counted.
 * A median needs 5 sessions. It describes; it sets no target and gives no advice.
 */
export const WINDOW_DAYS = 30;
/** A session longer than this was left open, not lifted: its end says nothing about when the person finished. */
export const MAX_SESSION_MIN = 6 * 60;

export const mealSessionsSpec = {
  path: '/api/trials/meal-sessions',
  query: { days: String(WINDOW_DAYS) },
  ttl: 300_000,
  // The sessions are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    sessions: z.array(
      z.object({
        date: z.string(),
        startedAt: z.string(),
        endedAt: z.string(),
        minutesSinceFood: z.number().finite().nonnegative().nullable(),
        minutesToFood: z.number().finite().nonnegative().nullable(),
        proteinAfterG: z.number().finite().nonnegative(),
        foodsAfter: z.number().int().nonnegative(),
        backfilled: z.number().int().nonnegative(),
      }),
    ),
  }),
};
export type MealSession = z.infer<typeof mealSessionsSpec.schema>['sessions'][number];

export type SessionRow = {
  date: string;
  /** The clock time the session began, in the person's zone. */
  start: string;
  sinceMin: number | null;
  toMin: number | null;
  proteinG: number;
};
export type Fig = { n: number; enough: boolean; median: number | null };
export type MealsAround = {
  from: string;
  /** The sessions used, newest first. */
  rows: SessionRow[];
  since: Fig;
  next: Fig;
  protein: Fig;
  /** Sessions of the window left out, and why. */
  notCounted: number;
  backfilled: number;
  tooLong: number;
};

const fig = (values: number[], round: (n: number) => number): Fig => {
  const enough = values.length >= MIN_GROUP_N;
  const m = enough ? median(values) : null;
  return { n: values.length, enough, median: m === null ? null : round(m) };
};

export function mealsAround(
  sessions: readonly MealSession[],
  counted: readonly Pick<CountedRow, 'date' | 'isToday' | 'foodLoggingComplete'>[],
  today: string,
  timezone: string | undefined,
): MealsAround {
  const tz = timezone ?? DEFAULT_TZ;
  const from = shiftDateStr(today, -WINDOW_DAYS);
  const days = new Set<string>();
  for (const c of counted) {
    const date = normalizeDateParamIso(c.date);
    if (date && !c.isToday && c.foodLoggingComplete) days.add(date);
  }
  const rows: SessionRow[] = [];
  let notCounted = 0;
  let backfilled = 0;
  let tooLong = 0;
  for (const s of sessions) {
    const date = normalizeDateParamIso(s.date);
    const start = new Date(s.startedAt);
    const end = new Date(s.endedAt);
    if (!date || date < from || date > today || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (!days.has(date)) {
      notCounted += 1;
      continue;
    }
    if ((end.getTime() - start.getTime()) / 60_000 > MAX_SESSION_MIN) {
      tooLong += 1;
      continue;
    }
    if (s.backfilled > 0) {
      backfilled += 1;
      continue;
    }
    rows.push({ date, start: formatTimeOfDay(start, tz), sinceMin: s.minutesSinceFood, toMin: s.minutesToFood, proteinG: s.proteinAfterG });
  }
  rows.sort((a, b) => (a.date === b.date ? (a.start < b.start ? 1 : -1) : a.date < b.date ? 1 : -1));
  const whole = (n: number) => Math.round(n);
  return {
    from,
    rows,
    since: fig(rows.flatMap((r) => (r.sinceMin === null ? [] : [r.sinceMin])), whole),
    next: fig(rows.flatMap((r) => (r.toMin === null ? [] : [r.toMin])), whole),
    protein: fig(rows.map((r) => r.proteinG), whole),
    notCounted,
    backfilled,
    tooLong,
  };
}

const minutes = (n: number) => `${formatCount(n)} min`;
const sessionsOf = (n: number) => plural(n, 'session', 'sessions');

export type MedianCard = { key: 'since' | 'next' | 'protein'; title: string; value: string; count: string; label: string };

/** The three medians as they show and as TalkBack reads them: the title, then the figure with its own count. */
export function medianCards(r: MealsAround): MedianCard[] {
  const make = (key: MedianCard['key'], title: string, f: Fig, render: (n: number) => string): MedianCard => {
    const count = sessionsOf(f.n);
    const value = f.enough && f.median !== null ? render(f.median) : withheldText(f.n, 'sessions');
    return { key, title, value, count, label: f.enough ? `${title}: median ${value} (${count}).` : `${title}: ${value}.` };
  };
  return [
    make('since', 'Last food to session start', r.since, minutes),
    make('next', 'Session end to next food', r.next, minutes),
    make('protein', 'Protein in the 3 hours after', r.protein, (n) => `${formatCount(n)} g`),
  ];
}

/** One session of the list, as it shows and as TalkBack reads it. */
export function sessionLines(row: SessionRow): string[] {
  return [
    row.sinceMin === null ? 'Last food: none in the 12 hours before' : `Last food: ${minutes(row.sinceMin)} before the start`,
    row.toMin === null ? 'Next food: none in the 12 hours after' : `Next food: ${minutes(row.toMin)} after the end`,
    `Protein in the 3 hours after: ${formatCount(row.proteinG)} g`,
  ];
}
export const sessionTitle = (row: SessionRow) => `${formatDateDisplay(row.date, 'weekday-date')}, started ${row.start}`;
export const sessionLabel = (row: SessionRow) => `${sessionTitle(row)}, 1 session. ${sessionLines(row).join('. ')}.`;

/** The sessions left out, with the reason, one per line. */
export function mealLeftOutLines(r: MealsAround): string[] {
  const out: string[] = [];
  if (r.notCounted > 0) out.push(`${sessionsOf(r.notCounted)} left out: not on a day the food log was marked complete.`);
  if (r.backfilled > 0) out.push(`${sessionsOf(r.backfilled)} left out: a meal around it was added after the day.`);
  if (r.tooLong > 0) out.push(`${sessionsOf(r.tooLong)} left out: longer than 6 hours.`);
  return out;
}

/** The one sentence on timing, with no target. */
export const TIMING_LINE = 'Total protein across the day matters more than when you eat it.';
