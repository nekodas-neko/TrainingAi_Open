import { normalizeDateParamIso, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { capitalize } from '@trainingai/shared/format/capitalize';
import { plural } from '@trainingai/shared/format/plural';
import { formatKg } from '@trainingai/shared/format/units';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { mean, quantile, roundTo } from '@trainingai/shared/stats';
import { figureText, withheldText } from './group-text';
import { liftingSessionsSpec } from './readiness-lifts';
import { trainedDays } from './training-days';

/**
 * Weigh-in rhythm (#4785): over the last 8 whole weeks (Monday to Sunday, the weeks before this one), each weigh-in
 * as its difference from the mean of that calendar week's weigh-ins, grouped by weekday and by whether the day before
 * was a lifting day, each with its count, plus the typical day-to-day swing. It shows your own day-to-day noise; it
 * is not a trend and it says nothing about why. It adds no statistic of its own: the weekly average is
 * a plain `mean` of that week's weigh-ins, the grouping, the average and the 5-weigh-in floor are `groupedComparison`,
 * the swing is `quantile`, and a lifting day is what Training days versus rest days counts (`trainedDays`).
 *
 * One weigh-in per day (a day with several is the mean of them). A week needs at least `MIN_WEEK_WEIGHINS` weighed
 * days to have an average worth comparing with; a week with fewer is left out and counted, because with one weigh-in
 * the difference is always zero. Dates are local days; a week is Monday to Sunday (`weekStartForDay`).
 */
export const RHYTHM_WEEKS = 8;
export const MIN_WEEK_WEIGHINS = 3;
/** Enough days of lifting sessions to cover the window and the day before its first day. */
export const RHYTHM_LIFT_DAYS = 70;

/** The lifting sessions, held in memory only (the route's read, asked for the window's length). */
export const rhythmLiftsSpec = { ...liftingSessionsSpec, query: { days: String(RHYTHM_LIFT_DAYS) } };

export const WEEKDAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const AFTER = ['after a lifting day', 'after a rest day'] as const;
export type After = (typeof AFTER)[number];
const METRICS = ['diff'] as const;

type WeightRow = { date: string; weightKg?: number | null };
type LiftRow = { date: string };

export type Swing = { n: number; typicalKg: number | null; largerKg: number | null };

export type WeighInRhythm = {
  from: string;
  to: string;
  /** Days with a weigh-in in the window, before any week was left out. */
  weighIns: number;
  /** Weeks with fewer than `MIN_WEEK_WEIGHINS` weigh-ins, left out. */
  weeksLeftOut: number;
  byWeekday: GroupResult<Weekday, 'diff'>[];
  byDayBefore: GroupResult<After, 'diff'>[];
  swing: Swing;
};

export function rhythmWindow(today: string) {
  const thisWeek = weekStartForDay(today);
  return { from: shiftDateStr(thisWeek, -7 * RHYTHM_WEEKS), to: shiftDateStr(thisWeek, -1) };
}

/** One weight per local day inside the window: the mean of the day's weigh-ins. */
function perDay(rows: readonly WeightRow[], from: string, to: string): Map<string, number> {
  const byDay = new Map<string, number[]>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    const kg = row.weightKg;
    if (!date || date < from || date > to || typeof kg !== 'number' || !Number.isFinite(kg) || kg <= 0) continue;
    byDay.set(date, [...(byDay.get(date) ?? []), kg]);
  }
  return new Map([...byDay].map(([date, kgs]) => [date, mean(kgs)!]));
}

export function weighInRhythm(today: string, weights: readonly WeightRow[], lifts: readonly LiftRow[]): WeighInRhythm {
  const { from, to } = rhythmWindow(today);
  const days = perDay(weights, from, to);
  const liftDays = trainedDays(lifts, []);
  const weeks = new Map<string, string[]>();
  for (const date of days.keys()) weeks.set(weekStartForDay(date), [...(weeks.get(weekStartForDay(date)) ?? []), date]);
  const weekdayRows: { group: Weekday; values: { diff: number } }[] = [];
  const beforeRows: { group: After; values: { diff: number } }[] = [];
  let weeksLeftOut = 0;
  for (const dates of weeks.values()) {
    if (dates.length < MIN_WEEK_WEIGHINS) {
      weeksLeftOut += 1;
      continue;
    }
    const average = mean(dates.map((d) => days.get(d)!))!;
    for (const date of dates) {
      const diff = days.get(date)! - average;
      const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      weekdayRows.push({ group: WEEKDAYS[weekday], values: { diff } });
      beforeRows.push({ group: liftDays.has(shiftDateStr(date, -1)) ? AFTER[0] : AFTER[1], values: { diff } });
    }
  }
  const steps: number[] = [];
  for (const [date, kg] of days) {
    const next = days.get(shiftDateStr(date, 1));
    if (next !== undefined) steps.push(Math.abs(next - kg));
  }
  const enough = steps.length >= MIN_GROUP_N;
  return {
    from,
    to,
    weighIns: days.size,
    weeksLeftOut,
    byWeekday: groupedComparison(weekdayRows, WEEKDAYS, METRICS),
    byDayBefore: groupedComparison(beforeRows, AFTER, METRICS),
    swing: { n: steps.length, typicalKg: enough ? quantile(steps, 0.5) : null, largerKg: enough ? quantile(steps, 0.9) : null },
  };
}

const WEIGH_IN: [string, string] = ['weigh-in', 'weigh-ins'];

/** "+0.4 kg against your weekly average"; the sign is in the words and a zero reads as no difference. */
export function againstAverage(kg: number): string {
  const r = roundTo(kg, 1);
  if (r === 0) return 'the same as your weekly average';
  return `${r > 0 ? '+' : '−'}${formatKg(Math.abs(r))} against your weekly average`;
}

export type RhythmLines = { title: string; count: string; lines: string[]; label: string };

function linesOf<K extends string>(title: string, groups: readonly GroupResult<K, 'diff'>[], name: (g: K) => string): RhythmLines {
  const total = groups.reduce((t, g) => t + g.days, 0);
  const count = plural(total, 'weigh-in', 'weigh-ins');
  const lines = groups.map((g) => `${name(g.group)}: ${g.enough ? figureText(g.metrics.diff, WEIGH_IN, againstAverage) : withheldText(g.days, 'weigh-ins')}`);
  return { title, count, lines, label: `${title}, ${count}. ${lines.join('. ')}.` };
}

export const weekdayLines = (r: WeighInRhythm) => linesOf('By weekday', r.byWeekday, (g) => g);
export const dayBeforeLines = (r: WeighInRhythm) => linesOf('By the day before', r.byDayBefore, capitalize);

/** The typical swing with its count, as it shows and as TalkBack reads it. */
export function swingLines(s: Swing): RhythmLines {
  const title = 'Day to day';
  const count = plural(s.n, 'pair of days', 'pairs of days');
  const lines =
    s.typicalKg === null
      ? [`Swing between one weigh-in and the next: ${withheldText(s.n, 'pairs of days')}`]
      : [
          `Typical swing between one weigh-in and the next: ${formatKg(s.typicalKg)} (${count})`,
          `Larger swing, on 1 day in 10: ${formatKg(s.largerKg!)} (${count})`,
        ];
  return { title, count, lines, label: `${title}, ${count}. ${lines.join('. ')}.` };
}

export const RHYTHM_NOTE = `The last ${RHYTHM_WEEKS} whole weeks, Monday to Sunday, not this one. Each weigh-in is compared with the plain average of that week's weigh-ins, so a week needs at least ${MIN_WEEK_WEIGHINS} weighed days to count. A group needs at least ${MIN_GROUP_N} weigh-ins before a figure shows. This shows your own day-to-day noise. It is not a trend, and it says nothing about why a day was higher or lower. Nothing in the app reads it.`;

export const leftOutText = (r: WeighInRhythm): string | null =>
  r.weeksLeftOut === 0 ? null : `${plural(r.weeksLeftOut, 'week', 'weeks')} left out: fewer than ${MIN_WEEK_WEIGHINS} weighed days.`;
