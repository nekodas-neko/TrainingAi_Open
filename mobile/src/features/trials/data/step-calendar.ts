import { MONTH_NAMES, formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { dayStepCount } from '@trainingai/shared/health/activity-steps';
import { median, quantile } from '@trainingai/shared/stats';
import { notEnough } from './not-enough';
import { recordedSteps } from './weekday-weekend';
import { dayText as sourcesText, stepDay, stepLogsSpec, stepRowsSpec, type StepLog, type StepRow } from './steps-sources';

/**
 * Step calendar (#4867): a month grid of daily step totals, each day shaded into one of five bands of the person's own
 * range. A day's total is `dayStepCount`, the figure the steps goal and Streaks use, so the grid matches the rest of the
 * app. The bands are the person's own fifths over every day in the year of body rows, so they stay the same from month
 * to month. A band is a name and a number as well as a shade; the grid sets no target and gives no advice.
 *
 * Today and later days are left blank: today's steps are still being counted. A day with no steps recorded is shown as
 * that, never as zero. The treadmill part of a day is read from the 30 days of activity logs the app already holds, so
 * a day older than that counts the device's steps alone, and the screen says so.
 */
export const BAND_NAMES = ['Lowest', 'Lower', 'Middle', 'Higher', 'Highest'] as const;
export const BAND_COUNT = BAND_NAMES.length;
/** Days with steps needed before the fifths mean anything; with fewer the grid shows the steps without bands. */
export const BAND_MIN_DAYS = 10;
/** Days of activity logs the app reads for Health: `?days=30` covers today minus 29 through today. */
export const LOG_DAYS = 30;

export const stepCalendarRowsSpec = stepRowsSpec;
export const stepCalendarLogsSpec = stepLogsSpec;

export type CalendarDay = {
  date: string;
  /** `steps`: a total. `none`: no steps recorded. `open`: today or later, still being counted. */
  state: 'steps' | 'none' | 'open';
  total: number | null;
  /** 1 (lowest) to 5 (highest); null without a total or without enough days for bands. */
  band: number | null;
};

export type BandRange = { band: number; name: string; from: number; to: number; days: number };

export type CalendarMonth = {
  /** `yyyy-MM`. */
  month: string;
  title: string;
  /** Blank cells before the 1st, Monday first. */
  lead: number;
  days: CalendarDay[];
  withSteps: number;
  middle: number | null;
  /** True when a day of the month with steps is older than the activity logs the app reads, so its treadmill steps are not in its total. */
  beyondLogs: boolean;
};

export type StepCalendar = {
  today: string;
  /** The oldest and newest months the grid can show: the first month with steps, and this one. */
  first: string;
  last: string;
  /** Days with steps in the whole read, which the bands are cut from. */
  basisDays: number;
  bands: BandRange[];
  enough: boolean;
  /** The four cut points between the fifths; empty without enough days. */
  cuts: number[];
  /** Every day with a total, by date. */
  totals: Map<string, number>;
};

const dateOf = (raw: string) => raw.replace(/\//g, '-');
export const monthOf = (date: string) => date.slice(0, 7);
export const monthTitle = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

export function shiftMonth(month: string, by: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Days in a month, from the calendar alone: no clock, so a month with a clock change has its 28 to 31 days. */
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Every day's total, the way the steps goal counts it, for the days up to yesterday. */
function dayTotals(rows: readonly StepRow[], logs: readonly StepLog[], today: string): Map<string, number> {
  const device = new Map<string, number | null | undefined>();
  for (const row of rows) device.set(dateOf(row.date), row.steps);
  const byDate = new Map<string, StepLog[]>();
  for (const log of logs) byDate.set(dateOf(log.date), [...(byDate.get(dateOf(log.date)) ?? []), log]);
  const totals = new Map<string, number>();
  for (const date of new Set([...device.keys(), ...byDate.keys()])) {
    if (date >= today) continue;
    const total = dayStepCount(recordedSteps(device.get(date)), byDate.get(date) ?? []);
    if (total !== null) totals.set(date, total);
  }
  return totals;
}

export function stepCalendar(rows: readonly StepRow[], logs: readonly StepLog[], today: string): StepCalendar {
  const totals = dayTotals(rows, logs, today);
  const values = [...totals.values()];
  const enough = values.length >= BAND_MIN_DAYS;
  const cuts = enough ? [0.2, 0.4, 0.6, 0.8].map((q) => quantile(values, q)!) : [];
  const bands = enough
    ? BAND_NAMES.map((name, i) => {
        const inBand = values.filter((v) => bandOf(v, cuts) === i + 1);
        return { band: i + 1, name, from: inBand.length ? Math.min(...inBand) : 0, to: inBand.length ? Math.max(...inBand) : 0, days: inBand.length };
      }).filter((b) => b.days > 0)
    : [];
  const dates = [...totals.keys()].sort();
  return { today, first: dates.length ? monthOf(dates[0]) : monthOf(today), last: monthOf(today), basisDays: values.length, bands, enough, cuts, totals };
}

/** A total's band, 1 to 5, from the cut points between the fifths. A total equal to a cut sits in the lower band. */
const bandOf = (value: number, cuts: readonly number[]) => 1 + cuts.filter((cut) => value > cut).length;

export function calendarMonth(calendar: StepCalendar, month: string): CalendarMonth {
  const count = daysInMonth(month);
  const days: CalendarDay[] = [];
  for (let day = 1; day <= count; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const total = calendar.totals.get(date) ?? null;
    if (date >= calendar.today) days.push({ date, state: 'open', total: null, band: null });
    else if (total === null) days.push({ date, state: 'none', total: null, band: null });
    else days.push({ date, state: 'steps', total, band: calendar.enough ? bandOf(total, calendar.cuts) : null });
  }
  const totals = days.flatMap((d) => (d.total === null ? [] : [d.total]));
  const logsFrom = shiftDateStr(calendar.today, -(LOG_DAYS - 1));
  return {
    month,
    title: monthTitle(month),
    // Monday first, as the app's weeks run.
    lead: (new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)).getUTCDay() + 6) % 7,
    days,
    withSteps: totals.length,
    middle: median(totals),
    beyondLogs: days.some((d) => d.date < logsFrom && d.state === 'steps'),
  };
}

const steps = (value: number) => `${formatCount(value)} ${value === 1 ? 'step' : 'steps'}`;
export const bandName = (band: number) => BAND_NAMES[band - 1];
export const dayLabel = (day: CalendarDay) => formatDateDisplay(day.date, 'weekday-date');

/** What a cell says to TalkBack, "Sat, 14 Nov: 12,300 steps, Highest band"; the same words the legend uses. */
export function dayText(day: CalendarDay): string {
  if (day.state === 'open') return 'Not counted yet';
  if (day.total === null) return 'No steps recorded';
  return day.band === null ? steps(day.total) : `${steps(day.total)}, ${bandName(day.band)} band`;
}

/** The compact figure in a narrow cell: 8,420 as "8.4k", under 1,000 as is. */
export const compactSteps = (value: number) => (value < 1000 ? String(value) : `${Number((value / 1000).toFixed(1))}k`);

export function bandLine(range: BandRange): string {
  return `${range.band}, ${range.name}: ${range.from === range.to ? steps(range.from) : `${formatCount(range.from)} to ${steps(range.to)}`}`;
}

export function summaryLine(month: CalendarMonth): string {
  if (month.withSteps === 0) return `${month.title}: no days with steps recorded.`;
  return `${month.title}: ${plural(month.withSteps, 'day', 'days')} with steps. Middle day ${steps(Math.round(month.middle!))}.`;
}

export const bandsNote = (calendar: StepCalendar) =>
  `${notEnough('days', calendar.basisDays, BAND_MIN_DAYS)}, so the days are shown without bands.`;

/**
 * Where one finished day's steps came from, for the day tapped on the grid. A day older than the activity logs the app
 * reads has only the device's figure, and says that rather than claiming no treadmill steps.
 */
export function daySources(rows: readonly StepRow[], logs: readonly StepLog[], date: string, today: string): string {
  const row = rows.filter((r) => dateOf(r.date) === date).at(-1);
  const read = date >= shiftDateStr(today, -(LOG_DAYS - 1));
  const day = stepDay(date, recordedSteps(row?.steps), read ? logs.filter((log) => dateOf(log.date) === date) : []);
  if (read) return sourcesText(day);
  return day.total === null
    ? 'No steps recorded by the device. Treadmill sessions are not read this far back.'
    : `${steps(day.total)} from the device. Treadmill sessions are not read this far back.`;
}
