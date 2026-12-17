import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_WEAR_HOURS } from '@trainingai/shared/health/wear-confidence';

/**
 * Wear and gaps (#4861): the hours the device was worn on each of the last 13 whole days, from the worn hours the
 * health trends read already carries. That read holds 14 days ending today (`app/api/health/trends/route.ts`), and
 * the window ends yesterday: today is still being worn, so its hours would read as low wear only because the day is
 * not over. So 13 whole days, never a 14th day the read does not hold, which would always show as "no reading".
 *
 * Two things are kept apart, and neither is guessed. A day with no reading at all (no row, or no worn hours in it) is
 * a gap. A day is "low wear" only from its worn hours, below the app's own low-wear line (`MIN_WEAR_HOURS`, the one
 * every baseline excludes days by). Whether such a day also lacks a resting heart rate or a sleep score is read from
 * that day's own row; no cause is claimed.
 */
export const WEAR_DAYS = 13;
export const WEAR_LINE_HOURS = MIN_WEAR_HOURS;

export type WearRow = {
  date: string;
  wornHours?: number | null;
  rhrBpm?: number | null;
  sleepScore?: number | null;
};

export type WearDay = {
  date: string;
  /** `worn`: at or over the line. `low`: a reading under it. `none`: no reading. */
  state: 'worn' | 'low' | 'none';
  hours: number | null;
  noRestingHr: boolean;
  noSleepScore: boolean;
};

export type WearView = {
  from: string;
  to: string;
  days: WearDay[];
  low: number;
  none: number;
  lowWithoutHr: number;
  lowWithoutSleep: number;
};

const dateOf = (raw: string) => raw.replace(/\//g, '-');
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function wearWindow(today: string) {
  return { from: shiftDateStr(today, -WEAR_DAYS), to: shiftDateStr(today, -1) };
}

/** Each of the 13 days, newest first, with the reading its row holds or none. Days are local dates, stepped as dates. */
export function wearView(rows: readonly WearRow[], today: string): WearView {
  const { from, to } = wearWindow(today);
  const byDate = new Map<string, WearRow>();
  for (const row of rows) byDate.set(dateOf(row.date), row);
  const days: WearDay[] = [];
  for (let back = 1; back <= WEAR_DAYS; back += 1) {
    const date = shiftDateStr(today, -back);
    const row = byDate.get(date);
    const hours = row && isNumber(row.wornHours) && row.wornHours >= 0 ? row.wornHours : null;
    days.push({
      date,
      hours,
      state: hours === null ? 'none' : hours < WEAR_LINE_HOURS ? 'low' : 'worn',
      noRestingHr: !isNumber(row?.rhrBpm),
      noSleepScore: !isNumber(row?.sleepScore),
    });
  }
  const low = days.filter((d) => d.state === 'low');
  return {
    from,
    to,
    days,
    low: low.length,
    none: days.filter((d) => d.state === 'none').length,
    lowWithoutHr: low.filter((d) => d.noRestingHr).length,
    lowWithoutSleep: low.filter((d) => d.noSleepScore).length,
  };
}

/** Whether any day has a reading: with none, the screen says there is nothing yet instead of empty rows. */
export const hasWearReading = (view: WearView) => view.days.some((d) => d.state !== 'none');

const hoursText = (hours: number) => `${Number((Math.round(hours * 10) / 10).toFixed(1))} h`;

/** "Wed, 16 Dec" and what the day holds: "21.5 h worn", "9 h worn, low wear" or "no reading". */
export function dayText(day: WearDay): string {
  if (day.state === 'none') return 'No reading';
  return day.state === 'low' ? `${hoursText(day.hours!)} worn, low wear` : `${hoursText(day.hours!)} worn`;
}
export const dayLabel = (day: WearDay) => formatDateDisplay(day.date, 'weekday-date');

/** The line under the rows. Both counts are counts of what the rows hold; nothing says why. */
export function summaryLines(view: WearView): string[] {
  const lines: string[] = [];
  const line = hoursText(WEAR_LINE_HOURS);
  lines.push(
    view.low === 0 ? `No day under ${line} worn.` : `${plural(view.low, 'day', 'days')} under ${line} worn.`,
  );
  if (view.low > 0) {
    lines.push(
      `Of those, ${view.lowWithoutHr} ${view.lowWithoutHr === 1 ? 'has' : 'have'} no resting heart rate and ${view.lowWithoutSleep} ${view.lowWithoutSleep === 1 ? 'has' : 'have'} no sleep score.`,
    );
  }
  if (view.none > 0) lines.push(`${plural(view.none, 'day', 'days')} with no reading.`);
  return lines;
}
