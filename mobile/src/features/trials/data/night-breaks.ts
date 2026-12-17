import { shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { actualSleepWindow } from '@trainingai/shared/health/actual-sleep-window';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import { mean } from '@trainingai/shared/stats';
import { notEnough } from './not-enough';

/**
 * When the night breaks (#4867): from each night's stored stage sequence (`sleepPhase5Min`, one digit for each 5 minutes,
 * `4` is awake), where in the night the awake time sits, by the hour after falling asleep, over the last 30 nights.
 *
 * "After falling asleep" is the first block that is not awake, the same start `actualSleepWindow` gives; the awake time
 * before it (getting to sleep) and after the last block of sleep (lying in bed after waking) are not breaks in the night
 * and are not counted. A night is left out when it is still being recorded, when the source or the person marked it
 * partial (`isPartialNight`), or a second row for a date already taken; a night with no stage sequence is counted as
 * having none, never as a night with no awake time. Nothing here is a reading of good or bad sleep.
 */
export const BREAK_NIGHTS = 30;
/** Fewer nights with a stage sequence than this and the screen gives no figures. */
export const BREAK_MIN_NIGHTS = 7;
/** A night this long awake or longer is counted in "had N or more minutes in awake periods during the night". */
export const LONG_AWAKE_MIN = 20;
/** Hours after falling asleep shown; a later hour is counted in the last one. */
export const BREAK_HOURS = 12;
const EPOCH_MIN = 5;
const AWAKE = '4';

export type BreakNight = {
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

export type NightBreaks = {
  date: string;
  awakeMinutes: number;
  /** Awake minutes in each hour after falling asleep, `BREAK_HOURS` long. */
  byHour: number[];
  /** Awake periods that began in each hour. */
  periods: number[];
};

export type BreakHour = { hour: number; minutes: number; perNight: number; periods: number };

export type BreaksView = {
  from: string;
  to: string;
  /** Nights in the window that are whole nights: not provisional, not partial, one for a date. */
  nights: number;
  /** Of those, the ones with a stage sequence to read. */
  staged: NightBreaks[];
  /** Nights that have a stage sequence with some sleep in it but no times for when it started and ended. */
  codedNoWindow: number;
  hours: BreakHour[];
  /** Hour with the most awake minutes; null when none of the nights had any awake time. */
  peakHour: number | null;
  /** Mean awake minutes a night over the staged nights. */
  meanMinutes: number | null;
  longNights: number;
};

const dateOf = (raw: string) => raw.replace(/\//g, '-');
const hourIndex = (epoch: number) => Math.min(BREAK_HOURS - 1, Math.floor((epoch * EPOCH_MIN) / 60));

/**
 * The awake time of one night, by hour after falling asleep; null when there is no stage sequence to read (none stored, or
 * every block awake, which has no first block of sleep). The sequence is read from its first block of sleep to its last.
 */
export function nightBreaks(night: BreakNight): NightBreaks | null {
  const codes = night.sleepPhase5Min;
  if (!codes || !actualSleepWindow(night)) return null;
  const blocks = [...codes];
  const first = blocks.findIndex((c) => c !== AWAKE);
  let last = blocks.length - 1;
  while (last > first && blocks[last] === AWAKE) last -= 1;
  const byHour = Array.from({ length: BREAK_HOURS }, () => 0);
  const periods = Array.from({ length: BREAK_HOURS }, () => 0);
  let awakeMinutes = 0;
  for (let i = first; i <= last; i += 1) {
    if (blocks[i] !== AWAKE) continue;
    const hour = hourIndex(i - first);
    byHour[hour] += EPOCH_MIN;
    awakeMinutes += EPOCH_MIN;
    if (blocks[i - 1] !== AWAKE) periods[hour] += 1;
  }
  return { date: dateOf(night.date), awakeMinutes, byHour, periods };
}

const hasSleepCodes = (night: BreakNight) => !!night.sleepPhase5Min && [...night.sleepPhase5Min].some((c) => c !== AWAKE);
const hasWindowTimes = (night: BreakNight) => !!(night.phaseWindowStart ?? night.sleepStart) && !!(night.phaseWindowEnd ?? night.sleepEnd);

export function breaksWindow(today: string) {
  return { from: shiftDateStr(today, -(BREAK_NIGHTS - 1)), to: today };
}

export function breaksView(rows: readonly BreakNight[], today: string): BreaksView {
  const { from, to } = breaksWindow(today);
  const seen = new Set<string>();
  const staged: NightBreaks[] = [];
  let codedNoWindow = 0;
  for (const night of rows) {
    const date = dateOf(night.date);
    if (date < from || date > to || night.provisional || isPartialNight(night) || seen.has(date)) continue;
    seen.add(date);
    const breaks = nightBreaks(night);
    if (breaks) staged.push(breaks);
    else if (hasSleepCodes(night) && !hasWindowTimes(night)) codedNoWindow += 1;
  }
  staged.sort((a, b) => (a.date < b.date ? 1 : -1));
  const hours = Array.from({ length: BREAK_HOURS }, (_, hour) => {
    const minutes = staged.reduce((sum, n) => sum + n.byHour[hour], 0);
    return {
      hour,
      minutes,
      perNight: staged.length ? minutes / staged.length : 0,
      periods: staged.reduce((sum, n) => sum + n.periods[hour], 0),
    };
  });
  const most = Math.max(...hours.map((h) => h.minutes));
  return {
    from,
    to,
    nights: seen.size,
    staged,
    codedNoWindow,
    hours,
    peakHour: most > 0 ? hours.find((h) => h.minutes === most)!.hour : null,
    meanMinutes: mean(staged.map((n) => n.awakeMinutes)),
    longNights: staged.filter((n) => n.awakeMinutes >= LONG_AWAKE_MIN).length,
  };
}

/** What the screen can show: nothing recorded, no stage sequence on the phone, a sequence without its times, too few nights, or the figures. */
export type BreaksState = 'empty' | 'no-stages' | 'no-window' | 'few' | 'ready';
export function breaksState(view: BreaksView): BreaksState {
  if (view.nights === 0) return 'empty';
  if (view.staged.length === 0) return view.codedNoWindow > 0 ? 'no-window' : 'no-stages';
  return view.staged.length < BREAK_MIN_NIGHTS ? 'few' : 'ready';
}

/** "3 to 4 h" for hour 3; the last hour is "11 h or later". */
export const hourName = (hour: number) => (hour >= BREAK_HOURS - 1 ? `${hour} h or later` : `${hour} to ${hour + 1} h`);

/** The line for nights that have a stage sequence but no times for it, so the awake time cannot be placed in the night. */
export const noWindowLine = (view: BreaksView) =>
  `${plural(view.codedNoWindow, 'night', 'nights')} of ${view.nights} ${view.codedNoWindow === 1 ? 'has' : 'have'} a stage sequence but no times for when it started and ended, so there is nothing to show about when the night broke.`;

const minutesText = (minutes: number) => `${Number(minutes.toFixed(1))} min`;

/** One hour's row as it is shown and as TalkBack reads it. */
export function hourText(hour: BreakHour): string {
  if (hour.minutes === 0) return 'no awake time';
  return `${minutesText(hour.perNight)} a night, ${plural(hour.periods, 'awake period', 'awake periods')}`;
}
export const hourLabel = (hour: BreakHour) => `${hourName(hour.hour)} after falling asleep`;

export function summaryLines(view: BreaksView): string[] {
  if (view.peakHour === null) return [`No awake periods in these ${plural(view.staged.length, 'night', 'nights')}.`];
  return [
    `Most of the time in awake periods during the night falls ${hourName(view.peakHour)} after falling asleep, ${Math.round(view.meanMinutes!)} min a night on average.`,
    `${view.longNights} of ${plural(view.staged.length, 'night', 'nights')} had ${LONG_AWAKE_MIN} or more minutes in awake periods during the night.`,
  ];
}

export const fewLine = (view: BreaksView) => `${notEnough('nights', view.staged.length, BREAK_MIN_NIGHTS, `with a stage sequence in the last ${BREAK_NIGHTS}`)}.`;
