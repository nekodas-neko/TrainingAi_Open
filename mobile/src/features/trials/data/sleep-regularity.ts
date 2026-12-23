import { formatDateDisplay, formatTimeOfDay, shiftDateStr } from '@trainingai/shared/date-utils';
import { actualSleepWindow, wokeTime } from '@trainingai/shared/health/actual-sleep-window';
import { isPartialNight } from '@trainingai/shared/health/partial-night';
import { computeSleepStartConsistency, computeWakeConsistency } from '@trainingai/shared/health/sleep-consistency';

/** How many nights back, today included, the spread is read over. */
export const REGULARITY_NIGHTS = 14;
/** Fewer nights than this and the screen says so instead of giving a figure. */
export const REGULARITY_MIN_NIGHTS = 5;

export type RegularityNight = {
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

export type NightTimes = { date: string; bedAt: string | null; wakeAt: string | null };

/** One night spoken whole: "12 Dec, bed 23:10, woke 06:45", with "not recorded" for a time that is missing. */
export function nightLabel(night: NightTimes, timezone: string | undefined): string {
  const at = (value: string | null) => (value ? formatTimeOfDay(value, timezone) : 'not recorded');
  return `${formatDateDisplay(night.date, 'short')}, bed ${at(night.bedAt)}, woke ${at(night.wakeAt)}`;
}

/** The time the person woke, as every printed wake time in the app reads it. */
const wakeInstant = (night: RegularityNight): string | null =>
  wokeTime(night) ?? actualSleepWindow(night)?.end ?? night.sleepEnd ?? null;

const parses = (at: string | null | undefined): at is string => !!at && !Number.isNaN(new Date(at).getTime());

/**
 * The nights in the last 14 days (today included) with their bed and wake instants. The bedtime is the
 * raw `sleepStart` the Sleep trends card reads, the wake is when the person woke (`wokeTime`); a night the
 * ring was off for part of, or one still being recorded, is left out, as the sleep averages do. A night's
 * `date` is read with either separator.
 */
export function regularityNights(nights: readonly RegularityNight[], today: string): NightTimes[] {
  const from = shiftDateStr(today, -(REGULARITY_NIGHTS - 1));
  const seen = new Set<string>();
  const out: NightTimes[] = [];
  for (const night of nights) {
    const date = night.date.replace(/\//g, '-');
    if (date < from || date > today || night.provisional || isPartialNight(night) || seen.has(date)) continue;
    const bedAt = parses(night.sleepStart) ? night.sleepStart : null;
    const woke = wakeInstant(night);
    const wakeAt = parses(woke) ? woke : null;
    if (bedAt === null && wakeAt === null) continue;
    seen.add(date);
    out.push({ date, bedAt, wakeAt });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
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

/** The same rounded spread as `spreadText`, short enough for a tile: "±30 min". */
export function spreadTile(minutes: number): string {
  const rounded = roundedSpread(minutes);
  if (rounded < 5) return 'under 5 min';
  if (rounded < 90) return `±${rounded} min`;
  const m = rounded % 60;
  return `±${Math.floor(rounded / 60)} h${m === 0 ? '' : ` ${m} min`}`;
}

export type Regularity = {
  nights: NightTimes[];
  bedNights: number;
  wakeNights: number;
  bedSpread: number | null;
  wakeSpread: number | null;
};

export function regularity(nights: readonly NightTimes[], timezone: string | null | undefined): Regularity {
  const tz = timezone ?? undefined;
  const beds = nights.flatMap((n) => (n.bedAt === null ? [] : [n.bedAt]));
  const wakes = nights.flatMap((n) => (n.wakeAt === null ? [] : [n.wakeAt]));
  return {
    nights: [...nights],
    bedNights: beds.length,
    wakeNights: wakes.length,
    // The bedtime figure is the Sleep trends card's own helper: same source, same divisor.
    bedSpread: beds.length < REGULARITY_MIN_NIGHTS ? null : computeSleepStartConsistency(beds, tz).sdMinutes,
    wakeSpread: wakes.length < REGULARITY_MIN_NIGHTS ? null : computeWakeConsistency(wakes, tz).sdMinutes,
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
