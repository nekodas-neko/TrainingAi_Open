import { msToHHMMInTz, shiftDateStr } from '@trainingai/shared/date-utils';
import { isPartialNight } from '@trainingai/shared/health/partial-night';

/** How many nights back, today included, the spread is read over. */
export const REGULARITY_NIGHTS = 14;
/** Fewer nights than this and the screen says so instead of giving a figure. */
export const REGULARITY_MIN_NIGHTS = 5;

export type RegularityNight = {
  date: string;
  sleepStart?: string | null;
  manualSleepStart?: string | null;
  onsetAt?: string | null;
  sleepEnd?: string | null;
  finalWakeAt?: string | null;
  provisional?: boolean;
  partialNightAt?: string | null;
  recordingIncomplete?: boolean | null;
};

export type NightTimes = { date: string; bed: number | null; wake: number | null; bedAt: string | null; wakeAt: string | null };

const MINUTES_IN_DAY = 1440;

/** Minutes past local midnight, in the person's timezone, of an instant; null when it does not parse. */
export function minutesOfDay(at: string | null | undefined, timezone: string | null | undefined): number | null {
  if (!at || Number.isNaN(new Date(at).getTime())) return null;
  const clock = /^(\d{2}):(\d{2})$/.exec(msToHHMMInTz(at, timezone ?? undefined));
  return clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
}

/**
 * The nights in the last 14 days (today included) with their bed and wake clock times. The bedtime is the
 * one the person remembered, else when sleep began, else when the device says it started; a night the ring
 * was off for part of, or one still being recorded, is left out, as the sleep averages do. A night's `date`
 * is read with either separator.
 */
export function regularityNights(
  nights: readonly RegularityNight[],
  today: string,
  timezone: string | null | undefined,
): NightTimes[] {
  const from = shiftDateStr(today, -(REGULARITY_NIGHTS - 1));
  const seen = new Set<string>();
  const out: NightTimes[] = [];
  for (const night of nights) {
    const date = night.date.replace(/\//g, '-');
    if (date < from || date > today || night.provisional || isPartialNight(night) || seen.has(date)) continue;
    const bedAt = night.manualSleepStart ?? night.onsetAt ?? night.sleepStart ?? null;
    const wakeAt = night.finalWakeAt ?? night.sleepEnd ?? null;
    const bed = minutesOfDay(bedAt, timezone);
    const wake = minutesOfDay(wakeAt, timezone);
    if (bed === null && wake === null) continue;
    seen.add(date);
    out.push({ date, bed, wake, bedAt: bed === null ? null : bedAt, wakeAt: wake === null ? null : wakeAt });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

/**
 * The spread of clock times around midnight, as a standard deviation in minutes. Times are treated as
 * points on a 24-hour circle, so 23:30 and 00:30 are an hour apart, not 23 hours. Null for fewer than
 * `REGULARITY_MIN_NIGHTS` times.
 */
export function clockSpreadMinutes(times: readonly number[]): number | null {
  if (times.length < REGULARITY_MIN_NIGHTS) return null;
  const angle = (minutes: number) => (minutes / MINUTES_IN_DAY) * 2 * Math.PI;
  const x = times.reduce((sum, t) => sum + Math.cos(angle(t)), 0) / times.length;
  const y = times.reduce((sum, t) => sum + Math.sin(angle(t)), 0) / times.length;
  const mean = ((Math.atan2(y, x) / (2 * Math.PI)) * MINUTES_IN_DAY + MINUTES_IN_DAY) % MINUTES_IN_DAY;
  const offsets = times.map((t) => {
    let d = t - mean;
    if (d > MINUTES_IN_DAY / 2) d -= MINUTES_IN_DAY;
    if (d < -MINUTES_IN_DAY / 2) d += MINUTES_IN_DAY;
    return d;
  });
  const variance = offsets.reduce((sum, d) => sum + d * d, 0) / (times.length - 1);
  return Math.sqrt(variance);
}

/** To the nearest 5 minutes, which is as much as nights of clock times can say. */
export const roundedSpread = (minutes: number) => Math.round(minutes / 5) * 5;

/** "about 70 minutes", "about 1 h 15 min", or "under 5 minutes". */
export function spreadText(minutes: number): string {
  const rounded = roundedSpread(minutes);
  if (rounded < 5) return 'under 5 minutes';
  if (rounded < 90) return `about ${rounded} minutes`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `about ${h} h` : `about ${h} h ${m} min`;
}

export type Regularity = {
  nights: NightTimes[];
  bedNights: number;
  wakeNights: number;
  bedSpread: number | null;
  wakeSpread: number | null;
};

export function regularity(nights: readonly NightTimes[]): Regularity {
  const beds = nights.flatMap((n) => (n.bed === null ? [] : [n.bed]));
  const wakes = nights.flatMap((n) => (n.wake === null ? [] : [n.wake]));
  return {
    nights: [...nights],
    bedNights: beds.length,
    wakeNights: wakes.length,
    bedSpread: clockSpreadMinutes(beds),
    wakeSpread: clockSpreadMinutes(wakes),
  };
}

/** The line for the top figure. */
export function bedLine(r: Regularity): string {
  return r.bedSpread === null
    ? `Fewer than ${REGULARITY_MIN_NIGHTS} nights with a bedtime in the last ${REGULARITY_NIGHTS} days, so there is no figure yet.`
    : `Your bedtime varies by ${spreadText(r.bedSpread)}.`;
}
export function wakeLine(r: Regularity): string {
  return r.wakeSpread === null
    ? `Fewer than ${REGULARITY_MIN_NIGHTS} nights with a wake time, so there is no figure yet.`
    : `Your wake time varies by ${spreadText(r.wakeSpread)}.`;
}
