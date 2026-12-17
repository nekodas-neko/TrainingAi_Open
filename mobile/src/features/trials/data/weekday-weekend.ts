import { formatMinutesOfDay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { notEnough, notEnoughInline } from './not-enough';
import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import { minutesFromNoon } from '@trainingai/shared/health/sleep-consistency';
import { mean } from '@trainingai/shared/stats';
import { countedReadSpec, type CountedRow } from './shared-reads';
import { durationText } from './sleep-debt';

/**
 * Weekday versus weekend (#4734): the last 8 weeks, Monday to Friday beside Saturday and Sunday. It adds no
 * formula: the averages are `mean` from `stats.ts`, the bedtime is `minutesFromNoon` (the one the bedtime
 * consistency figure uses, so 23:30 and 00:15 sit 45 minutes apart), and a night is left out by
 * `isPartialNight` as the sleep averages leave it out. Calories and protein come from
 * `/api/nutrition/counted-days`, which counts calories by the rule the weekly summary uses and marks a day
 * complete by the rule the energy balance uses; only days marked complete count. A night counts on the day
 * the person woke (the date the sleep list gives it). A comparison, never a score; it gives no advice.
 */
export const WINDOW_DAYS = 56;
/** Days a group needs before its average is shown. */
export const MIN_DAYS = 4;

/** The 56 days ending yesterday, today left out (it is still being lived). */
export const windowRange = (today: string) => ({ from: shiftDateStr(today, -WINDOW_DAYS), to: shiftDateStr(today, -1) });

/** The shared counted-days read (56 days, the route's limit), which every counted-days Trial slices its own window from. */
export const weekCountedDaysSpec = countedReadSpec;
export type WeekCountedDay = CountedRow;

/** The nights read 56 days back (the route's default is 30). Kept under a key of its own, which the trial forgets when it is off. */
export const WEEK_NIGHTS_QUERY = { days: String(WINDOW_DAYS) } as const;

export type WeekBodyRow = { date: string; steps?: number | null };
export type WeekNight = {
  date: string;
  durationHours?: number | null;
  sleepStart?: string | null;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
  provisional?: boolean;
};

export type Group = 'weekday' | 'weekend';
/** Monday to Friday and Saturday to Sunday, by the calendar date alone. */
export function groupOf(date: string): Group {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6 ? 'weekend' : 'weekday';
}

export type Side = { n: number; avg: number | null };
export type MetricKey = 'calories' | 'protein' | 'steps' | 'sleep' | 'bedtime';
export type Metric = {
  key: MetricKey;
  label: string;
  /** What a day is counted on, in words. */
  basis: string;
  weekday: Side;
  weekend: Side;
  /** Both groups have at least `MIN_DAYS` days behind them. */
  enough: boolean;
  /** Weekend minus weekday, in the metric's unit (minutes for sleep and bedtime); null unless `enough`. */
  diff: number | null;
};

export const finitePositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * The one rule for whether a day has a step count (#4874): a stored count, 0 included, is a recorded day; no stored
 * count (no row, null, not a finite number, negative) is not. Every steps screen decides through this; the two that
 * also fold in logged treadmill steps (`dayStepCount`) then add the treadmill-only day, which has no stored count.
 */
export const recordedSteps = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/** The sentence each screen says about it. Two, because the screens differ in whether treadmill steps are folded in. */
export const ZERO_STEPS_RULE = 'A day stored as 0 steps counts as a recorded day of 0; a day with no stored step count is not recorded.';
export const ZERO_STEPS_RULE_WITH_TREADMILL =
  'A day stored as 0 steps counts as a recorded day of 0; a day with no stored step count is recorded only if it has logged treadmill steps.';

export type Point = { date: string; value: number };
function side(points: readonly Point[], group: Group): Side {
  const values = points.filter((p) => groupOf(p.date) === group).map((p) => p.value);
  return { n: values.length, avg: mean(values) };
}
function metric(key: MetricKey, label: string, basis: string, points: readonly Point[]): Metric {
  const weekday = side(points, 'weekday');
  const weekend = side(points, 'weekend');
  const enough = weekday.n >= MIN_DAYS && weekend.n >= MIN_DAYS && weekday.avg !== null && weekend.avg !== null;
  return { key, label, basis, weekday, weekend, enough, diff: enough ? weekend.avg! - weekday.avg! : null };
}

/** One value per local day inside the window, the first of a repeated date, dates read with either separator. */
export function perDay<T extends { date: string }>(rows: readonly T[], today: string, value: (row: T) => number | null): Point[] {
  const { from, to } = windowRange(today);
  const seen = new Set<string>();
  const out: Point[] = [];
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    if (!date || date < from || date > to || seen.has(date)) continue;
    const v = value(row);
    if (v === null) continue;
    seen.add(date);
    out.push({ date, value: v });
  }
  return out;
}

/** The nights the sleep averages count: not provisional, not partial. */
export const usableNightsOf = <T extends WeekNight>(nights: readonly T[]): T[] => nights.filter((n) => !n.provisional && !isPartialNight(n));

export type WeekdayWeekend = { from: string; to: string; metrics: Metric[]; sentence: string };

export function weekdayWeekend(
  today: string,
  timezone: string | undefined,
  counted: readonly WeekCountedDay[],
  body: readonly WeekBodyRow[],
  nights: readonly WeekNight[],
): WeekdayWeekend {
  const complete = counted.filter((d) => !d.isToday && d.foodLoggingComplete);
  const usableNights = usableNightsOf(nights);
  const metrics = [
    metric('calories', 'Calories', 'days food logging was marked complete', perDay(complete, today, (d) => d.calories)),
    metric('protein', 'Protein', 'days food logging was marked complete', perDay(complete, today, (d) => d.proteinG)),
    metric('steps', 'Steps', 'days with a step count', perDay(body, today, (r) => recordedSteps(r.steps))),
    metric('sleep', 'Sleep', 'nights', perDay(usableNights, today, (n) => (finitePositive(n.durationHours) ? n.durationHours * 60 : null))),
    metric(
      'bedtime',
      'Bedtime',
      'nights with a bedtime',
      perDay(usableNights, today, (n) => {
        if (!n.sleepStart || Number.isNaN(new Date(n.sleepStart).getTime())) return null;
        return minutesFromNoon(n.sleepStart, timezone);
      }),
    ),
  ];
  return { ...windowRange(today), metrics, sentence: summaryLine(metrics) };
}

const signed = (n: number, unit: string) => {
  const r = Math.round(n);
  return r === 0 ? `about the same ${unit}` : `${r > 0 ? '+' : '−'}${formatCount(Math.abs(r))} ${unit}`;
};

/** The change from weekdays to weekends in one metric, as a short phrase; null when there is not enough to say. */
export function diffPhrase(m: Metric): string | null {
  if (!m.enough || m.diff === null) return null;
  const r = Math.round(m.diff);
  switch (m.key) {
    case 'calories':
      return r === 0 ? 'calories about the same' : `${r > 0 ? '+' : '−'}${formatKcal(Math.abs(r))}`;
    case 'protein':
      return r === 0 ? 'protein about the same' : signed(m.diff, 'g protein');
    case 'steps':
      return r === 0 ? 'steps about the same' : signed(m.diff, 'steps');
    case 'sleep':
      return r === 0 ? 'sleep about the same' : `${durationText(Math.abs(r))} ${r > 0 ? 'more' : 'less'} sleep`;
    case 'bedtime':
      return r === 0 ? 'bedtime about the same' : `bedtime ${formatCount(Math.abs(r))} min ${r > 0 ? 'later' : 'earlier'}`;
  }
}

/** "weekends: +480 kcal, bedtime 62 min later"; only the metrics with at least 4 days in each group. */
export function summaryLine(metrics: readonly Metric[]): string {
  const parts = metrics.map(diffPhrase).filter((p): p is string => p !== null);
  if (parts.length > 0) return `Weekends: ${parts.join(', ')}.`;
  const closest = Math.max(0, ...metrics.map((m) => Math.min(m.weekday.n, m.weekend.n)));
  return `${notEnough('days', closest, MIN_DAYS, 'in each group')}.`;
}

const avgText = (m: Metric, s: Side): string => {
  if (s.avg === null) return notEnoughInline('days', s.n, MIN_DAYS);
  switch (m.key) {
    case 'calories':
      return formatKcal(s.avg);
    case 'protein':
      return `${formatCount(s.avg)} g`;
    case 'steps':
      return `${formatCount(s.avg)} steps`;
    case 'sleep':
      return durationText(s.avg);
    case 'bedtime':
      return clock(s.avg);
  }
};
/** Minutes after noon as a clock time in the app's one form: 690 is 11:30 pm, 735 is 12:15 am. */
function clock(minutesAfterNoon: number): string {
  return formatMinutesOfDay(Math.round(minutesAfterNoon) + 720);
}

/** One group's cell: the average, with the days behind it, or "not enough days yet: 3 of at least 4" below 4. */
export function sideText(m: Metric, group: Group): string {
  const s = m[group];
  if (s.n < MIN_DAYS) return notEnoughInline('days', s.n, MIN_DAYS);
  return `${avgText(m, s)} (${plural(s.n)})`;
}
const plural = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** One metric read whole for TalkBack. */
export function metricLabel(m: Metric): string {
  const change = diffPhrase(m);
  return `${m.label}: weekdays ${sideText(m, 'weekday')}, weekends ${sideText(m, 'weekend')}.${change ? ` Weekends: ${change}.` : ''}`;
}
