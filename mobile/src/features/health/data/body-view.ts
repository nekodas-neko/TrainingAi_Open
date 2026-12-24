import { formatFixed, formatWaterMl } from '@trainingai/shared/format/number';
import { formatDateDisplay, formatTimeOfDay, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { formatBpm, formatBreathingRate, formatHoursMinutes, formatKg, formatMs } from '@trainingai/shared/format/units';
import { wokeAt } from '@trainingai/shared/health/actual-sleep-window';
import { evaluateWeightRateVsGoalBand } from '@trainingai/shared/health/long-term-goal-progress';
import { hrvBaselineBand as sharedHrvBand } from '@trainingai/shared/health/hrv-baseline';
import type { Tone } from '../../../shared/theme/theme';
import { metricValue, type BodyRow, type SleepRow } from './models';

// Pure view logic for the Health Body panel, kept out of the components so it can be tested without
// React Native. Domain maths (ranges, BMI, goal gaps, sleep window, week-on-week change) lives in
// packages/shared and is imported, never rewritten here.

/** A good / watch / bad cue, mapped to theme colours by the component that draws it. */
export type Cue = 'good' | 'watch' | 'bad';

/** "+0.3", "-0.2", "+0": the sign the current app prints. A fitted rate that rounds to -0 reads +0. */
export function signedRate(value: number): string {
  const v = Object.is(value, -0) ? 0 : value;
  return `${v >= 0 ? '+' : ''}${v}`;
}

/**
 * Where a printed sleep range ends: the time you woke, the end of the last non-awake epoch (#2830).
 * The stage minutes and the ribbon keep the recorded window, so this is only the displayed end.
 * Without a hypnogram it is the recorded wake, then the raw sleepEnd.
 */
export function sleepWokeEnd(row: SleepRow): string | null {
  return wokeAt(row);
}

/** The time the Sleep trend plots for a night: the raw bedtime, or the time you woke. */
export function sleepTrendAt(row: SleepRow, view: 'bedtime' | 'wake'): string | null {
  return view === 'bedtime' ? row.sleepStart : sleepWokeEnd(row);
}

/** The bed to wake range. Start is the raw bedtime and the end is the time you woke. */
export function sleepTimeRange(row: SleepRow | undefined, timezone: string): string | null {
  if (!row?.sleepStart || !row.sleepEnd) return null;
  const end = sleepWokeEnd(row) ?? row.sleepEnd;
  const from = formatTimeOfDay(row.sleepStart, timezone);
  const to = formatTimeOfDay(end, timezone);
  return from && to ? `${from} – ${to}` : null;
}

export type SleepChip = { key: string; label: string; tone: Tone };

/**
 * The night's HRV as the HRV card has it (#4254), else the source's own average labelled as the
 * source's, never both under one name.
 */
export function nightHrv(row: Pick<SleepRow, 'overnightHrvMs' | 'averageHrvMs'>): { ms: number; label: string } | null {
  if (row.overnightHrvMs != null) return { ms: row.overnightHrvMs, label: 'HRV (overnight)' };
  if (row.averageHrvMs != null) return { ms: row.averageHrvMs, label: 'HRV (source average)' };
  return null;
}

function hrvChipLabel(row: SleepRow): string | null {
  const h = nightHrv(row);
  return h === null ? null : `${h.label} ${formatMs(h.ms)}`;
}

/** The stage chips (a zero Awake is hidden) then the efficiency, onset, HRV, HR and breathing chips. */
export function sleepChips(row: SleepRow): { stages: SleepChip[]; vitals: SleepChip[] } {
  const stage = (key: string, title: string, hours: number | null, tone: Tone): SleepChip[] =>
    hours === null ? [] : [{ key, label: `${title} ${formatHoursMinutes(hours * 60)}`, tone }];
  const vital = (key: string, label: string | null, tone: Tone): SleepChip[] =>
    label === null ? [] : [{ key, label, tone }];
  return {
    stages: [
      ...stage('deep', 'Deep', row.deepSleepHours, 'sleep'),
      ...stage('rem', 'REM', row.remSleepHours, 'sleep'),
      ...stage('light', 'Light', row.lightSleepHours, 'sleep'),
      ...stage(
        'awake',
        'Awake',
        row.awakHours !== null && row.awakHours > 0 ? row.awakHours : null,
        'checkin',
      ),
    ],
    vitals: [
      ...vital('eff', row.efficiency === null ? null : `${row.efficiency}% eff`, 'activity'),
      ...vital(
        'onset',
        row.onsetLatencySec === null ? null : `↓ ${Math.round(row.onsetLatencySec / 60)}m onset`,
        'checkin',
      ),
      ...vital('hrv', hrvChipLabel(row), 'heart'),
      ...vital(
        'hr',
        row.lowestHeartRate === null ? null : `Lowest HR ${formatBpm(row.lowestHeartRate)}`,
        'heart',
      ),
      ...vital(
        'br',
        row.respiratoryRate === null ? null : formatBreathingRate(row.respiratoryRate),
        'recovery',
      ),
    ],
  };
}

/**
 * The days the progress summary's weekly rate is fitted over (`fourteenDaysAgo` in
 * app/api/progress-summary/route.ts). The pace line names it and the weight card's chart is drawn
 * over it. The Weight Trend card's own rate is `WEIGHT_TREND_WINDOW_DAYS` (30) long.
 */
export const WEIGHT_PACE_WINDOW_DAYS = 14;

/**
 * The weigh-ins of the last `days` local days ending `today`, newest first (the order the cards'
 * chart helper expects). Rows without a weight are dropped. Only picks which points are drawn; it
 * is not a rate calculation.
 */
export function weightSeriesOver<T extends { date: string; weightKg?: number | null }>(
  series: readonly T[],
  today: string,
  days: number,
): T[] {
  const from = shiftDateStr(today, -(days - 1));
  return series
    .filter((row) => row.weightKg != null && row.date >= from && row.date <= today)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** The body rows the fallback chart draws are the last seven days; nothing longer exists to draw. */
export const WEIGHT_FALLBACK_DAYS = 7;

/**
 * What a weight card draws and the window it names. With the 30-day series the window is the
 * rate's own (`days`); when that read failed the chart falls back to the seven-day body rows, and
 * the card says seven days, since 14 or 30 would claim more than it shows.
 */
export function weightWindow<T extends { date: string; weightKg?: number | null }>(
  series: readonly T[] | null | undefined,
  fallbackRows: readonly T[],
  today: string,
  days: number,
): { rows: T[]; days: number; fallback: boolean } {
  if (series) return { rows: weightSeriesOver(series, today, days), days, fallback: false };
  return {
    rows: weightSeriesOver(fallbackRows, today, WEIGHT_FALLBACK_DAYS),
    days: WEIGHT_FALLBACK_DAYS,
    fallback: true,
  };
}

/** The weight card's pace line: "On track · -0.4 kg/wk over 14 days", or null at goal or without a trend. */
export function weightPaceLine(
  weight: number | null,
  target: number | null,
  rateKgPerWeek: number | null,
): { text: string; cue: Cue } | null {
  if (weight === null || target === null || rateKgPerWeek === null) return null;
  const { status, rateKgPerWeek: rate } = evaluateWeightRateVsGoalBand(
    weight,
    target,
    rateKgPerWeek,
  );
  if (status === null || status === 'at_goal' || rate === null) return null;
  const label =
    status === 'on_track'
      ? 'On track'
      : status === 'too_slow'
        ? 'Slower than ideal pace'
        : status === 'too_fast'
          ? 'Faster than ideal pace'
          : 'Trending away from goal';
  const cue: Cue = status === 'on_track' ? 'good' : status === 'wrong_direction' ? 'bad' : 'watch';
  return {
    text: `${label} · ${signedRate(rate)} kg/wk over ${WEIGHT_PACE_WINDOW_DAYS} days`,
    cue,
  };
}

/** The HRV card cue: the band of the 7-day deviation from the 28-day baseline, as the current app maps it. */
export function hrvBaselineBand(deviationPct: number): { label: string; cue: Cue } {
  const band = sharedHrvBand(deviationPct);
  return {
    label: band.label,
    cue: band.label === 'High' ? 'good' : band.label === 'Moderate' ? 'watch' : 'bad',
  };
}

/** The ACWR zone wording the current app prints beside the ratio. */
export function acwrZoneLabel(interpretation: string | undefined): string | null {
  switch (interpretation) {
    case 'optimal':
      return 'Optimal zone';
    case 'high':
      return 'Slightly elevated';
    case 'very_high':
      return 'Overreaching risk';
    case 'low':
      return 'Detraining risk';
    default:
      return null;
  }
}

/** Unit and decimals of each heart reading, so a tile and its "vs your recent days" bar print it the same way. */
export const HEART_READING = {
  restingHeartRate: { unit: 'bpm', decimals: 0 },
  hrvMs: { unit: 'ms', decimals: 0 },
  spo2Pct: { unit: '%', decimals: 1 },
} as const;

/** "58 bpm", "65 ms", "97.0 %": a heart reading with its unit. */
export function heartReadingText(field: keyof typeof HEART_READING, value: number): string {
  const { unit, decimals } = HEART_READING[field];
  return metricValue(value, unit, decimals);
}

/** The newest non-null reading of a field, with the date only when it is not today's. */
export function latestReading(
  rows: readonly BodyRow[],
  field: 'restingHeartRate' | 'hrvMs' | 'spo2Pct',
  today: string,
): { value: number; staleDate: string | null } | null {
  const row = [...rows].sort((a, b) => b.date.localeCompare(a.date)).find((r) => r[field] !== null);
  return row
    ? { value: row[field] as number, staleDate: row.date === today ? null : row.date }
    : null;
}

/**
 * Precision and unit of each metric's "vs last week" line. Protein per kg (about 1 to 2.5) and
 * hours worn need a decimal or a 0.4 drop reads "same as last week"; every line names its unit.
 */
export const TREND_CHANGE_FORMAT = {
  proteinPerKg: { decimals: 1, unit: 'g/kg' },
  steps: { decimals: 0, unit: 'steps', unitSingular: 'step' },
  // Water is charted in litres, the unit its tile uses from 1 L up (#4416).
  waterMl: { decimals: 1, unit: 'L' },
  wornHours: { decimals: 1, unit: 'h' },
} as const;

/** A day's water in litres, the one unit the Water tile and its chart share. */
export const mlToLitres = (ml: number | null): number | null => (ml === null ? null : ml / 1000);

/**
 * One axis label per date, oldest first, for a fortnight chart: a date ("6 Oct") on the first point
 * and on each Monday, blank elsewhere. Nine-pixel weekday names for all 14 days touched and
 * repeated (#4416). A Monday within two points of the label before it is left blank, so no two
 * labels collide. LineChart centres each non-blank label under its own point.
 */
export function dateAxis(dates: readonly string[]): string[] {
  let last = -3;
  return dates.map((date, i) => {
    const wanted = i === 0 || weekStartForDay(date) === date;
    if (!wanted || i - last < 3) return '';
    last = i;
    return formatDateDisplay(date, 'short');
  });
}

/**
 * Today's non-wear seconds from `/api/oura/stats` (#3699): the generic `wear` shape when the server
 * sends it (null there means no wear today), else the older `daily.nonWearTimeSec` a server from
 * before that field still sends.
 */
export function todayNonWearSec(stats: {
  wear?: { nonWearSec: number } | null;
  daily: { nonWearTimeSec: number | null } | null;
}): number | null {
  if (stats.wear !== undefined) return stats.wear?.nonWearSec ?? null;
  return stats.daily?.nonWearTimeSec ?? null;
}

/** Seconds the ring has been worn so far today: the elapsed day minus non-wear time, never negative. */
export function wornSeconds(nonWearTimeSec: number | null, elapsedSec: number): number | null {
  return nonWearTimeSec === null ? null : Math.max(0, elapsedSec - nonWearTimeSec);
}

/** "From 4 readings" / "From 1 reading". */
export function readingCount(count: number): string {
  return `From ${count} reading${count === 1 ? '' : 's'}`;
}

/** The water goal wording: "Goal: 2.5 L" or "Goal: 800 ml"; null when there is no goal. */
export function waterGoalText(goalMl: number | null | undefined): string | null {
  return goalMl && goalMl > 0 ? `Goal: ${formatWaterMl(goalMl)}` : null;
}

/** The training-load answer has no figure, no monotony or strain and no program still settling in: an empty card. */
export function loadIsEmpty(
  load: { interpretation?: string | null; acwr?: number | null; monotony?: number | null; strain?: number | null } | null,
): boolean {
  if (!load || load.interpretation === 'baselining' || load.monotony != null || load.strain != null) return false;
  return load.interpretation === 'insufficient_data' || load.acwr === null;
}

/** The muscle-status row's title and severity: capitalised words, as the current app's capitalize class shows them. */
export function titleCaseWords(text: string): string {
  return text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/**
 * A body figure in a history list. Body weight always reads to one decimal ("82.0 kg"), as on Home and
 * the scale card (#4559); every other figure reads as its card does.
 */
export function bodyMetricText(
  field: string,
  shown: number | null | undefined,
  unit: string,
  decimals: number,
): string {
  return field === 'weightKg' && typeof shown === 'number' && Number.isFinite(shown)
    ? formatKg(shown)
    : metricValue(shown, unit, decimals);
}

/**
 * "82.0 → 79.5 kg": a weight goal line to one decimal at both ends, as the figure above prints it. A
 * body-fat line reads as the Body Fat card does ("21.3% → 18%"), which trims a trailing zero.
 */
export function goalPairText(from: number, to: number, unit: string): string {
  if (unit === '%') return `${metricValue(from, '', 1)}% → ${metricValue(to, '', 1)}%`;
  const one = (value: number) => formatFixed(value, 1);
  return `${one(from)} → ${one(to)} ${unit}`;
}

/** The weight card's caption: the chart's window, plus the last weigh-in when it was not today. */
export function weightCaption(days: number, lastLogged: string | null | undefined, today: string): string {
  const window = `Last ${days} days`;
  return lastLogged && lastLogged !== today
    ? `${window} · last logged ${formatDateDisplay(lastLogged, 'short')}`
    : window;
}

/**
 * The two ends of a weight chart's scale: the readings' range widened out to half units, and never
 * less than one unit tall, so a few hundred grams of drift does not fill the card (#4394).
 */
export function weightAxis(values: readonly (number | null)[]): readonly [number, number] | undefined {
  const read = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!read.length) return undefined;
  let low = Math.floor(Math.min(...read) * 2) / 2;
  let high = Math.ceil(Math.max(...read) * 2) / 2;
  if (high === low) {
    // Every reading on one half unit: a line between the two, not along the bottom one.
    low -= 0.5;
    high += 0.5;
  } else if (high - low < 1) {
    // Widen on the side the readings lean against, keeping both ends on a half unit.
    if (high - Math.max(...read) <= Math.min(...read) - low) high += 1 - (high - low);
    else low -= 1 - (high - low);
  }
  return [low, high];
}
