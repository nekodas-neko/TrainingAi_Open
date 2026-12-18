import { DEFAULT_TZ, formatDateDisplay, formatTimeOfDay, msToHHMMInTz, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { actualSleepWindow } from '@trainingai/shared/health/actual-sleep-window';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import { notEnough } from './not-enough';

/**
 * Sleep strip (#4879): the last 4 weeks of nights, one thin bar a night on one clock axis from 6 pm to midday the next
 * day, every bar the same colour. It adds no figure: a night is the window the Sleep screen shows (`actualSleepWindow`,
 * else the recorded start and end), left out by the rules the sleep averages use (still being recorded, marked or
 * recorded as partial, a second row for a date). A bar's place comes from the local clock in the person's zone and its
 * length from the two instants, so a night over a clock change keeps the local times it was recorded at. Every time
 * shown goes through `formatTimeOfDay`. It names no target and no regularity score and reads no night as good or bad.
 */
export const STRIP_NIGHTS = 28;
/** The axis starts at this local clock time and runs this many minutes, to midday. */
export const AXIS_START_MIN = 18 * 60;
export const AXIS_MINUTES = 18 * 60;
/** Fewer nights drawn than this and the screen says so rather than drawing a strip of one or two. */
export const STRIP_MIN_NIGHTS = 3;

export type StripNight = {
  date: string;
  sleepStart?: string | null;
  sleepEnd?: string | null;
  sleepPhase5Min?: string | null;
  phaseWindowStart?: string | null;
  phaseWindowEnd?: string | null;
  provisional?: boolean;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
};

export type StripBar = {
  date: string;
  /** Where the bar starts and how long it is, as fractions of the axis (0 to 1). */
  left: number;
  width: number;
  label: string;
};

export type StripView = {
  from: string;
  to: string;
  bars: StripBar[];
  /** Nights in the window marked or recorded as partial: not drawn, counted. */
  partial: number;
  /** Nights in the window that are still being recorded. */
  recording: number;
  /** Whole nights with no usable start and end. */
  noTimes: number;
  /** Sleeps that start between midday and 6 pm: the axis has no place for them, so they are counted, not drawn. */
  afternoon: number;
};

export const stripWindow = (today: string) => ({ from: shiftDateStr(today, -(STRIP_NIGHTS - 1)), to: today });

const instant = (value: string | null | undefined) => {
  if (!value) return NaN;
  return new Date(value).getTime();
};

/** Minutes after the axis start for a local clock time; null for a time between midday and 6 pm, which the axis cannot hold. */
function axisMinute(at: number, tz: string): number | null {
  const [h, m] = msToHHMMInTz(at, tz).split(':').map(Number);
  const sinceStart = (((h * 60 + m - AXIS_START_MIN) % 1440) + 1440) % 1440;
  return sinceStart >= AXIS_MINUTES ? null : sinceStart;
}

/** One night's words, said the way a tap shows it: "Tue, 9 Dec, fell asleep 11:40 pm, woke 7:05 am". */
export const barLabel = (date: string, start: number, end: number, tz: string) =>
  `${formatDateDisplay(date, 'weekday-date')}, fell asleep ${formatTimeOfDay(start, tz)}, woke ${formatTimeOfDay(end, tz)}`;

export function stripView(rows: readonly StripNight[], today: string, timezone?: string | null): StripView {
  const tz = timezone ?? DEFAULT_TZ;
  const { from, to } = stripWindow(today);
  const seen = new Set<string>();
  const bars: StripBar[] = [];
  let partial = 0;
  let recording = 0;
  let noTimes = 0;
  let afternoon = 0;
  for (const night of rows) {
    const date = normalizeDateParamIso(night.date);
    if (!date || date < from || date > to || seen.has(date)) continue;
    seen.add(date);
    if (night.provisional) {
      recording += 1;
      continue;
    }
    if (isPartialNight(night)) {
      partial += 1;
      continue;
    }
    const window = actualSleepWindow(night) ?? { start: night.sleepStart ?? '', end: night.sleepEnd ?? '' };
    const start = instant(window.start);
    const end = instant(window.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      noTimes += 1;
      continue;
    }
    const left = axisMinute(start, tz);
    if (left === null) {
      afternoon += 1;
      continue;
    }
    const length = Math.min((end - start) / 60_000, AXIS_MINUTES - left);
    bars.push({ date, left: left / AXIS_MINUTES, width: Math.max(length, 1) / AXIS_MINUTES, label: barLabel(date, start, end, tz) });
  }
  bars.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { from, to, bars, partial, recording, noTimes, afternoon };
}

export type StripState = 'empty' | 'few' | 'ready';
export const stripState = (view: StripView): StripState =>
  view.bars.length >= STRIP_MIN_NIGHTS ? 'ready' : view.bars.length + view.partial + view.recording + view.noTimes + view.afternoon === 0 ? 'empty' : 'few';

export const fewLine = (view: StripView) => `${notEnough('nights', view.bars.length, STRIP_MIN_NIGHTS, `in the last ${STRIP_NIGHTS}`)}.`;

/** The nights not drawn, with the reason, one per line. */
export function leftOutLines(view: StripView): string[] {
  const out: string[] = [];
  const nights = (n: number) => plural(n, 'night', 'nights');
  if (view.partial > 0) out.push(`${nights(view.partial)} left off: only part of the night was recorded.`);
  if (view.recording > 0) out.push(`${nights(view.recording)} left off: still being recorded.`);
  if (view.noTimes > 0) out.push(`${nights(view.noTimes)} left off: no start and end time on this phone.`);
  if (view.afternoon > 0) out.push(`${plural(view.afternoon, 'sleep', 'sleeps')} left off: started between midday and 6 pm, which this clock does not cover.`);
  return out;
}

/** The axis marks under the strip: clock times, in the person's own 12-hour form. */
export const AXIS_MARKS = [
  { at: 0, text: '6 pm' },
  { at: 6 / 18, text: '12 am' },
  { at: 1, text: '12 pm' },
] as const;

export const STRIP_NOTE =
  'Each bar runs from when you fell asleep to when you woke, on one clock from 6 pm to midday. It draws the nights; it does not score them or compare them with a target.';
