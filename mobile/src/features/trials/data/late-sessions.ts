import { DEFAULT_TZ, localClockTimeToDate, msToHHMMInTz, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { durationText } from './sleep-debt';
import { bpm, figureText, minutes, ms, withheldText } from './group-text';
import { gapBucket, HOUR_MS, type Gap } from './last-meal';
import { usableNightsOf, type WeekNight } from './weekday-weekend';
import { type LiftingSession } from './shared-reads';

/**
 * Late sessions and sleep (#4804): the last 56 nights grouped by the gap from the end of that evening's last
 * lifting session to the sleep start: under 2 h, 2 to 4 h, over 4 h, or no session that evening. Per group the
 * nights, the time to fall asleep, the sleep hours, the lowest heart rate and the HRV, each with its own count.
 * The night rules are Weekday versus weekend's (`usableNightsOf`: not provisional, not marked partial), the
 * grouping and the 5-night floor are `groupedComparison`, and the gap buckets are Last meal to bedtime's
 * (`gapBucket`). An evening runs from 12:00 local on the day before the sleep start's own evening to the sleep
 * start; a session that ended after midnight but before bed belongs to it, one that ended after bed does not.
 * The last of several sessions counts. It names no cutoff and advises nothing.
 */
export const NIGHTS = 56;

export const SESSION_GAPS = ['under2', 'twoToFour', 'over4', 'none'] as const satisfies readonly (Gap | 'none')[];
export type SessionGap = (typeof SESSION_GAPS)[number];
export const SESSION_GAP_LABEL: Record<SessionGap, string> = {
  under2: 'Session ended under 2 h before bed',
  twoToFour: 'Session ended 2 to 4 h before bed',
  over4: 'Session ended over 4 h before bed',
  none: 'No session that evening',
};
type Metric = 'latency' | 'sleep' | 'restingHr' | 'hrv';

const positive = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** A night as the sleep list gives it: the weekday-versus-weekend night plus the figures this Trial groups. */
export type LateNight = WeekNight & {
  onsetLatencySec?: number | null;
  lowestHeartRate?: number | null;
  averageHrvMs?: number | null;
};
/** The two instants of a session this Trial needs. */
export type SessionSpan = Pick<LiftingSession, 'startedAt' | 'endedAt'>;

export type LateSessions = {
  groups: GroupResult<SessionGap, Metric>[];
  /** Nights placed in a group. */
  counted: number;
  /** Nights left out: a whole night with no bedtime, or a session that evening with no recorded end. */
  noBedtime: number;
  noSessionEnd: number;
  /** Nights of the window with no usable measured night (none recorded, or marked partial). */
  noSleep: number;
};

/** The instant an evening starts: 12:00 local on the day the night began, which is the sleep start's day when it is at or after 12:00. */
export function eveningStart(sleepStart: Date, tz: string): Date {
  const startDay = toAestDay(sleepStart, tz);
  const hour = Number(msToHHMMInTz(sleepStart, tz).slice(0, 2));
  const evening = hour >= 12 ? startDay : shiftDateStr(startDay, -1);
  return localClockTimeToDate(evening, '12:00', tz) ?? new Date(sleepStart.getTime() - 12 * HOUR_MS);
}

export function lateSessions(
  sessions: readonly SessionSpan[],
  nights: readonly LateNight[],
  today: string,
  timezone: string | undefined,
): LateSessions {
  const tz = timezone ?? DEFAULT_TZ;
  const from = shiftDateStr(today, -NIGHTS);
  const spans = sessions.map((s) => ({
    start: new Date(s.startedAt).getTime(),
    end: s.endedAt ? new Date(s.endedAt).getTime() : NaN,
  }));
  const seen = new Set<string>();
  const rows: { group: SessionGap; values: Record<Metric, number | null> }[] = [];
  let noBedtime = 0;
  let noSessionEnd = 0;
  for (const n of usableNightsOf(nights)) {
    const date = normalizeDateParamIso(n.date);
    if (!date || date <= from || date > today || seen.has(date)) continue;
    seen.add(date);
    const bed = n.sleepStart ? new Date(n.sleepStart) : null;
    if (!bed || Number.isNaN(bed.getTime())) {
      noBedtime += 1;
      continue;
    }
    const open = eveningStart(bed, tz).getTime();
    const bedMs = bed.getTime();
    // A session of the evening: it began after midday and before bed. An end that was never recorded cannot be placed.
    const evening = spans.filter((s) => s.start >= open && s.start < bedMs);
    const unknownEnd = evening.some((s) => Number.isNaN(s.end));
    // A session that began earlier and ran into the evening counts by its end.
    const ends = spans.filter((s) => !Number.isNaN(s.end) && s.end >= open && s.end <= bedMs && s.end >= s.start).map((s) => s.end);
    if (unknownEnd && ends.length === 0) {
      noSessionEnd += 1;
      continue;
    }
    const group: SessionGap = ends.length === 0 ? 'none' : gapBucket(bedMs - Math.max(...ends));
    rows.push({
      group,
      values: {
        latency: n.onsetLatencySec == null ? null : positive(n.onsetLatencySec / 60),
        sleep: positive(n.durationHours),
        restingHr: positive(n.lowestHeartRate),
        hrv: positive(n.averageHrvMs),
      },
    });
  }
  return {
    groups: groupedComparison(rows, SESSION_GAPS, ['latency', 'sleep', 'restingHr', 'hrv'] as const),
    counted: rows.length,
    noBedtime,
    noSessionEnd,
    noSleep: Math.max(0, NIGHTS - seen.size),
  };
}

/** One group read whole, for the screen and for TalkBack. */
export function sessionGapLines(g: GroupResult<SessionGap, Metric>): { title: string; lines: string[]; label: string } {
  const title = SESSION_GAP_LABEL[g.group];
  if (!g.enough) {
    const lines = [withheldText(g.days, 'nights')];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const nights: [string, string] = ['night', 'nights'];
  const lines = [
    `Time to fall asleep: ${figureText(g.metrics.latency, nights, minutes)}`,
    `Sleep: ${figureText(g.metrics.sleep, nights, (h) => durationText(Math.round(h * 60)))}`,
    `Resting heart rate: ${figureText(g.metrics.restingHr, nights, bpm)}`,
    `HRV: ${figureText(g.metrics.hrv, nights, ms)}`,
  ];
  return { title, lines, label: `${title}, ${plural(g.days, 'night', 'nights')}. ${lines.join('. ')}.` };
}

/** The nights left out, with the reason, one per line. */
export function lateLeftOutLines(r: LateSessions): string[] {
  const out: string[] = [];
  if (r.noSessionEnd > 0) out.push(`${formatCount(r.noSessionEnd)} ${r.noSessionEnd === 1 ? 'night' : 'nights'} left out: a session that evening has no end time.`);
  if (r.noBedtime > 0) out.push(`${formatCount(r.noBedtime)} ${r.noBedtime === 1 ? 'night' : 'nights'} left out: no bedtime recorded.`);
  if (r.noSleep > 0) out.push(`${formatCount(r.noSleep)} ${r.noSleep === 1 ? 'night' : 'nights'} left out: no measured full night of sleep.`);
  return out;
}
