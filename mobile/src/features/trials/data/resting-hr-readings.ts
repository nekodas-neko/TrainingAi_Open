import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatBpm } from '@trainingai/shared/format/units';
import { median } from '@trainingai/shared/stats';
import { notEnough, notEnoughInline } from './not-enough';
import { WEEK_NIGHTS_QUERY, windowRange } from './weekday-weekend';

/**
 * Resting heart rate, three readings (#4861): for each of the last 8 weeks, the middle value (`median`) of three stored
 * numbers side by side: the day's resting heart rate (body rows), the night's lowest and the night's average (sleep
 * rows). No new metric is made and none is adjusted: each figure is a stored value, and the three are only aligned by week.
 *
 * A week is 7 local days, the 8 blocks ending yesterday, so the 56-night read covers all of them. A reading needs at
 * least `READING_MIN` values in the week to give a middle value; with fewer it says "not enough" (`notEnough`) and gives
 * none. A series with no value that week is left out of the row, so a week missing one reading shows the other two.
 * A night still being recorded is left out. A night marked partial, or whose recording was incomplete, keeps its heart rate: the
 * shared partial-night rule (`partial-night.ts`) drops only the duration-style fields and says heart rate is a real measurement.
 */
export const READING_WEEKS = 8;
export const READING_MIN = 3;
export const READING_NIGHTS_QUERY = WEEK_NIGHTS_QUERY;

export type BodyReadingRow = { date: string; restingHeartRate?: number | null };
export type NightReadingRow = {
  date: string;
  lowestHeartRate?: number | null;
  avgHeartRate?: number | null;
  provisional?: boolean;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
};

export const SERIES = ['day', 'low', 'avg'] as const;
export type Series = (typeof SERIES)[number];
export const SERIES_LABEL: Record<Series, string> = { day: 'Day resting', low: 'Night lowest', avg: 'Night average' };

export type SeriesWeek = { n: number; value: number | null };
export type ReadingWeek = {
  from: string;
  to: string;
  readings: Record<Series, SeriesWeek>;
};
export type Readings = { from: string; to: string; weeks: ReadingWeek[] };

const dateOf = (raw: string) => raw.replace(/\//g, '-');
const bpm = (value: number | null | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** The 8 weeks, oldest first, each with its middle values. */
export function readingWeeks(today: string, body: readonly BodyReadingRow[], nights: readonly NightReadingRow[]): Readings {
  const range = windowRange(today);
  const values: Record<Series, Map<string, number>> = { day: new Map(), low: new Map(), avg: new Map() };
  for (const row of body) {
    const date = dateOf(row.date);
    const value = bpm(row.restingHeartRate);
    if (value !== null && date >= range.from && date <= range.to) values.day.set(date, value);
  }
  for (const night of nights) {
    const date = dateOf(night.date);
    if (date < range.from || date > range.to || night.provisional) continue;
    const low = bpm(night.lowestHeartRate);
    const avg = bpm(night.avgHeartRate);
    if (low !== null) values.low.set(date, low);
    if (avg !== null) values.avg.set(date, avg);
  }
  const weeks: ReadingWeek[] = [];
  for (let w = 0; w < READING_WEEKS; w += 1) {
    const from = shiftDateStr(range.from, w * 7);
    const to = shiftDateStr(from, 6);
    const readings = {} as Record<Series, SeriesWeek>;
    for (const series of SERIES) {
      const inWeek = [...values[series]].filter(([date]) => date >= from && date <= to).map(([, value]) => value);
      readings[series] = { n: inWeek.length, value: inWeek.length >= READING_MIN ? median(inWeek) : null };
    }
    weeks.push({ from, to, readings });
  }
  return { ...range, weeks };
}

/** Whether any week holds a stored value at all; with none the screen says there is nothing to show yet. */
export const hasReadings = (view: Readings) => view.weeks.some((w) => SERIES.some((s) => w.readings[s].n > 0));

export const weekLabel = (week: ReadingWeek) => `${formatDateDisplay(week.from, 'short')} to ${formatDateDisplay(week.to, 'short')}`;

const NOUN: Record<Series, string> = { day: 'days', low: 'nights', avg: 'nights' };

/**
 * One week's figures, in one line: "Day resting 58 bpm, night lowest 51 bpm, night average 55 bpm". A reading with too few
 * values says so in place; a week where none reaches the minimum says "not enough" once; a week with no values says so.
 */
export function weekText(week: ReadingWeek): string {
  const present = SERIES.filter((s) => week.readings[s].n > 0);
  if (present.length === 0) return 'No readings';
  if (present.every((s) => week.readings[s].value === null)) {
    const most = Math.max(...present.map((s) => week.readings[s].n));
    return `${notEnough('readings', most, READING_MIN)}.`;
  }
  return present
    .map((s, i) => {
      const { n, value } = week.readings[s];
      const label = i === 0 ? SERIES_LABEL[s] : SERIES_LABEL[s].toLowerCase();
      return value === null ? `${label}: ${notEnoughInline(NOUN[s], n, READING_MIN)}` : `${label} ${formatBpm(value)}`;
    })
    .join(', ');
}

const direction = (delta: number) => (delta === 0 ? 'did not move' : `${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)} bpm`);

/**
 * "Night lowest up 4 bpm, day resting did not move": the oldest week with a figure against the newest, in whole bpm, for
 * each reading that has figures in two or more weeks. Only when the readings differ in how they moved, and only for
 * two or more of them, since one reading alone has nothing to be set beside.
 */
export function movementLine(view: Readings): string | null {
  const moves: { series: Series; delta: number }[] = [];
  for (const series of SERIES) {
    const figures = view.weeks.map((w) => w.readings[series].value).filter((v): v is number => v !== null);
    if (figures.length >= 2) moves.push({ series, delta: Math.round(figures[figures.length - 1]) - Math.round(figures[0]) });
  }
  if (moves.length < 2 || moves.every((m) => m.delta === moves[0].delta)) return null;
  const text = moves.map((m, i) => `${i === 0 ? SERIES_LABEL[m.series] : SERIES_LABEL[m.series].toLowerCase()} ${direction(m.delta)}`);
  return `From the first week with a figure to the last: ${text.join(', ')}.`;
}

export const READING_NOTE = `Each figure is the middle value of that week’s stored readings, with at least ${READING_MIN} needed. Nights still being recorded are left out; nights marked partial keep their heart rate.`;
