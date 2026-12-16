import { readStored } from './damaged';
import { z } from 'zod';
import { notEnough } from './not-enough';
import { formatTimeOfDay, localClockTimeToDate, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import { median } from '@trainingai/shared/stats';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { durationText } from './sleep-debt';

/**
 * Bedtime for tomorrow (#4821): the person types tomorrow's wake time and the Trial counts backwards over their own
 * median sleep hours and their own median time to fall asleep from the last 30 nights. Subtraction only: it gives no
 * advice on how much sleep to get and sets no target. A night counts by the rules the other night Trials use (one per
 * date, not provisional, not partial, a real duration); the medians are `median` from `stats.ts`. Under 7 counted nights
 * it says so and gives no time. The wake time is kept on this phone under the account's key and stays when the Trial is
 * switched off (#4788).
 */
export const BEDTIME_KEY = 'trials.bedtime-wake.v1';
/** Nights back from today, today included, that the medians are read over. */
export const BEDTIME_NIGHTS = 30;
/** Fewer counted nights than this and there is no time to give. */
export const BEDTIME_MIN_NIGHTS = 7;

export type BedtimeState = { wake: string | null };
export const emptyBedtime = (): BedtimeState => ({ wake: null });

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export function parseBedtime(raw: string | null): BedtimeState {
  if (!raw) return emptyBedtime();
  try {
    const parsed = z.object({ wake: clock.nullable().catch(null) }).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : emptyBedtime();
  } catch {
    return emptyBedtime();
  }
}
/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export const readBedtime = (storage: ScopedStorage): Promise<BedtimeState> => readStored(storage, BEDTIME_KEY, parseBedtime, undefined, (v) => JSON.stringify(v));
export const saveBedtime = (storage: ScopedStorage, value: BedtimeState) => storage.set(BEDTIME_KEY, JSON.stringify(value));

export type BedtimeNight = {
  date: string;
  durationHours?: number | null;
  onsetLatencySec?: number | null;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
  provisional?: boolean;
};

export type SleepMedians = {
  /** Nights counted for the hours: one per date inside the window with a real duration. */
  nights: number;
  /** Of those, nights that also have a time to fall asleep. */
  latencyNights: number;
  enough: boolean;
  medianHours: number | null;
  medianLatencyMin: number | null;
};

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** The medians over the last 30 nights; a night is left out as the sleep averages leave it out, and a date is read with either separator. */
export function sleepMedians(rows: readonly BedtimeNight[], today: string): SleepMedians {
  const from = shiftDateStr(today, -(BEDTIME_NIGHTS - 1));
  const seen = new Set<string>();
  const hours: number[] = [];
  const latency: number[] = [];
  for (const night of rows) {
    const date = normalizeDateParamIso(night.date);
    if (!date || date < from || date > today || seen.has(date) || night.provisional || isPartialNight(night)) continue;
    if (!real(night.durationHours)) continue;
    seen.add(date);
    hours.push(night.durationHours);
    if (real(night.onsetLatencySec)) latency.push(night.onsetLatencySec / 60);
  }
  const enough = hours.length >= BEDTIME_MIN_NIGHTS && latency.length >= BEDTIME_MIN_NIGHTS;
  return {
    nights: hours.length,
    latencyNights: latency.length,
    enough,
    medianHours: enough ? median(hours) : null,
    medianLatencyMin: enough ? median(latency) : null,
  };
}

export type BedtimePlan = {
  /** The figures as shown: hours to a tenth, latency to a minute. The subtraction uses exactly these. */
  hoursShown: number;
  latencyShown: number;
  wakeText: string;
  asleepText: string;
  lightsOutText: string;
  /** Where lights out falls: tonight, or after midnight (early tomorrow). */
  lightsOutDay: 'tonight' | 'after midnight';
  asleepDay: 'tonight' | 'after midnight';
  /** The whole answer in one sentence. */
  line: string;
  label: string;
};

/** True when `wake` (HH:MM) is a real clock time tomorrow in `timezone`: false for a time a clock change skips (the date library moves it to the next real minute, so a round trip tells). */
export function wakeTimeExists(wake: string | null, today: string, timezone: string): boolean {
  if (!wake) return true;
  const at = localClockTimeToDate(shiftDateStr(today, 1), wake, timezone);
  if (!at) return false;
  const back = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return back === wake;
}

/** Counts back from `wake` (HH:MM, tomorrow) by the sleep hours and then the time to fall asleep; null with no wake time or no medians. */
export function bedtimePlan(wake: string | null, medians: SleepMedians, today: string, timezone: string): BedtimePlan | null {
  if (!wake || !medians.enough || medians.medianHours === null || medians.medianLatencyMin === null) return null;
  const tomorrow = shiftDateStr(today, 1);
  const wakeAt = localClockTimeToDate(tomorrow, wake, timezone);
  if (!wakeAt || !wakeTimeExists(wake, today, timezone)) return null;
  const hoursShown = Math.round(medians.medianHours * 10) / 10;
  const latencyShown = Math.round(medians.medianLatencyMin);
  const sleepMin = Math.round(hoursShown * 10) * 6;
  const asleepAt = new Date(wakeAt.getTime() - sleepMin * 60_000);
  const lightsOutAt = new Date(asleepAt.getTime() - latencyShown * 60_000);
  const dayOf = (at: Date): 'tonight' | 'after midnight' => (toAestDay(at, timezone) === tomorrow ? 'after midnight' : 'tonight');
  const wakeText = formatTimeOfDay(wakeAt, timezone);
  const asleepText = formatTimeOfDay(asleepAt, timezone);
  const lightsOutText = formatTimeOfDay(lightsOutAt, timezone);
  const word = (at: Date) => (dayOf(at) === 'after midnight' ? ' (after midnight)' : '');
  const line =
    `To wake at ${wakeText} with your usual ${hoursShown.toFixed(1)} h of sleep and ${durationText(latencyShown)} to fall asleep: ` +
    `lights out about ${lightsOutText}${word(lightsOutAt)}, asleep by about ${asleepText}${word(asleepAt)}.`;
  return {
    hoursShown,
    latencyShown,
    wakeText,
    asleepText,
    lightsOutText,
    lightsOutDay: dayOf(lightsOutAt),
    asleepDay: dayOf(asleepAt),
    line,
    label: `${line} Based on the median of your last ${medians.nights} nights.`,
  };
}

/** Why there is no time yet, in plain words; null once there is one. */
export function notEnoughText(medians: SleepMedians): string | null {
  if (medians.enough) return null;
  const short = medians.nights < BEDTIME_MIN_NIGHTS ? medians.nights : medians.latencyNights;
  const what = medians.nights < BEDTIME_MIN_NIGHTS ? 'sleep recorded' : 'a time to fall asleep';
  return `${notEnough('nights', short, BEDTIME_MIN_NIGHTS, `with ${what} in the last ${BEDTIME_NIGHTS}`)}.`;
}

/** The line shown when the typed wake time is skipped by a clock change on that day. */
export const WAKE_SKIPPED_TEXT = 'That time does not exist tomorrow because the clocks change, so it cannot be counted back. Try a minute either side of it.';

export const BEDTIME_NOTE =
  'The hours and the time to fall asleep are the medians of your last 30 nights; a night with only part of the sleep recorded is left out. The time is a subtraction from the wake time you type: it is not a target.';
