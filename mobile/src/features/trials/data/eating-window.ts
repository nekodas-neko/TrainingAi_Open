import { z } from 'zod';
import { formatDateDisplay, formatMinutesOfDay, formatTimeOfDay, msToHHMMInTz, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { median } from '@trainingai/shared/stats';
import { durationText } from './sleep-debt';
import { withheldLine } from './group-text';
import type { WeekCountedDay } from './weekday-weekend';

/**
 * Eating window (#4767): for the last 30 days ending yesterday that were marked complete, the clock time of the first
 * and the last food eaten and the gap between them, with their medians, split into lifting days and other days. The
 * times are the eaten time the server stores (`logged_at` as `resolveEatenAt` set it), never when a row was made, read
 * through `/api/trials/eating-window`; a clock time is `formatTimeOfDay` in the person's zone. A day with a backfilled
 * meal is left out and counted, because a time entered afterwards can be the middle of a meal window rather than a
 * real clock time; so is a day with a single eating time (no window) or no food. It describes; it sets no fasting
 * target and gives no advice.
 */
export const WINDOW_DAYS = 30;

export const eatingWindowSpec = {
  path: '/api/trials/eating-window',
  query: { days: String(WINDOW_DAYS) },
  ttl: 300_000,
  // The days are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    days: z.array(
      z.object({
        date: z.string(),
        firstAt: z.string(),
        lastAt: z.string(),
        meals: z.number().int().nonnegative(),
        backfilled: z.number().int().nonnegative(),
      }),
    ),
  }),
};
export type EatenDay = z.infer<typeof eatingWindowSpec.schema>['days'][number];

/** The 30 days ending yesterday; today is still being eaten. */
export const eatingRange = (today: string) => ({ from: shiftDateStr(today, -WINDOW_DAYS), to: shiftDateStr(today, -1) });

export const GROUPS = ['lifting', 'other'] as const;
export type Kind = (typeof GROUPS)[number];
export const KIND_LABEL: Record<Kind, string> = { lifting: 'Lifting days', other: 'Other days' };

export type WindowDay = {
  date: string;
  /** Minutes since local midnight of the first and last food. */
  firstMin: number;
  lastMin: number;
  /** Minutes from the first to the last food. */
  gapMin: number;
  first: string;
  last: string;
  meals: number;
  kind: Kind;
};

export type EatingWindow = {
  from: string;
  to: string;
  /** Days of the window the food log was marked complete. */
  complete: number;
  days: WindowDay[];
  /** Complete days left out, and why. */
  noFood: number;
  backfilled: number;
  oneTime: number;
};

const MS_MIN = 60_000;
/** Minutes since local midnight, in the person's zone, from the shared clock helper. */
function minutesOfDay(at: Date, tz: string): number {
  const [h, m] = msToHHMMInTz(at, tz).split(':').map(Number);
  return h * 60 + m;
}

export function eatingWindow(
  today: string,
  tz: string,
  eaten: readonly EatenDay[],
  counted: readonly WeekCountedDay[],
  liftDates: readonly string[],
): EatingWindow {
  const { from, to } = eatingRange(today);
  const lifting = new Set(liftDates.map((d) => normalizeDateParamIso(d)).filter((d): d is string => !!d));
  const byDate = new Map<string, EatenDay>();
  for (const e of eaten) {
    const date = normalizeDateParamIso(e.date);
    if (date && !byDate.has(date)) byDate.set(date, e);
  }
  const out: EatingWindow = { from, to, complete: 0, days: [], noFood: 0, backfilled: 0, oneTime: 0 };
  const seen = new Set<string>();
  for (const c of counted) {
    const date = normalizeDateParamIso(c.date);
    if (!date || date < from || date > to || c.isToday || !c.foodLoggingComplete || seen.has(date)) continue;
    seen.add(date);
    out.complete += 1;
    const e = byDate.get(date);
    const first = e ? new Date(e.firstAt) : null;
    const last = e ? new Date(e.lastAt) : null;
    if (!e || e.meals < 1 || !first || !last || Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) {
      out.noFood += 1;
      continue;
    }
    if (e.backfilled > 0 || toAestDay(first, tz) !== date || toAestDay(last, tz) !== date) {
      out.backfilled += 1;
      continue;
    }
    const gap = Math.round((last.getTime() - first.getTime()) / MS_MIN);
    if (e.meals < 2 || gap <= 0) {
      out.oneTime += 1;
      continue;
    }
    out.days.push({
      date,
      firstMin: minutesOfDay(first, tz),
      lastMin: minutesOfDay(last, tz),
      gapMin: gap,
      first: formatTimeOfDay(first, tz),
      last: formatTimeOfDay(last, tz),
      meals: e.meals,
      kind: lifting.has(date) ? 'lifting' : 'other',
    });
  }
  out.days.sort((a, b) => (a.date < b.date ? -1 : 1));
  return out;
}

export type Medians = { n: number; enough: boolean; first: number | null; last: number | null; gap: number | null };

/** Medians of the first food, the last food and the gap; withheld under the floor of 5 days the other Trials use. */
export function medians(days: readonly WindowDay[]): Medians {
  const enough = days.length >= MIN_GROUP_N;
  return {
    n: days.length,
    enough,
    first: enough ? median(days.map((d) => d.firstMin)) : null,
    last: enough ? median(days.map((d) => d.lastMin)) : null,
    gap: enough ? median(days.map((d) => d.gapMin)) : null,
  };
}

export type Card = { key: 'all' | Kind; title: string; count: string; lines: string[]; label: string };

/** One card read whole, as it shows and as TalkBack reads it: the title, the day count and each median. */
export function cards(r: EatingWindow): Card[] {
  const make = (key: Card['key'], title: string, days: readonly WindowDay[]): Card => {
    const m = medians(days);
    const count = plural(m.n, 'day', 'days');
    const lines = m.enough
      ? [
          `Median first food: ${formatMinutesOfDay(m.first!)} (${count})`,
          `Median last food: ${formatMinutesOfDay(m.last!)} (${count})`,
          `Median gap between them: ${durationText(m.gap!)} (${count})`,
        ]
      : [withheldLine(m.n, 'days')];
    return { key, title, count, lines, label: `${title}, ${count}. ${lines.join('. ')}.` };
  };
  return [
    make('all', 'All counted days', r.days),
    ...GROUPS.map((k) => make(k, KIND_LABEL[k], r.days.filter((d) => d.kind === k))),
  ];
}

/** "18 of 30 days marked complete." and the days left out with the reason, one per line. */
export function coverageLines(r: EatingWindow): string[] {
  const lines = [`${r.complete} of ${WINDOW_DAYS} days were marked complete; ${plural(r.days.length, 'day', 'days')} are shown.`];
  if (r.backfilled > 0) lines.push(`${plural(r.backfilled, 'day', 'days')} left out: a meal was added after the day.`);
  if (r.oneTime > 0) lines.push(`${plural(r.oneTime, 'day', 'days')} left out: only one eating time.`);
  if (r.noFood > 0) lines.push(`${plural(r.noFood, 'day', 'days')} left out: no food logged.`);
  return lines;
}

/** One day of the strip, as it shows and as TalkBack reads it. */
export function dayLabel(d: WindowDay): string {
  const when = formatDateDisplay(d.date, 'weekday-date');
  return `${when}, ${d.kind === 'lifting' ? 'lifting day' : 'other day'}: first food ${d.first}, last food ${d.last}, ${durationText(d.gapMin)} between, ${plural(d.meals, 'meal', 'meals')}.`;
}
