import { shiftDateStr } from '@trainingai/shared/date-utils';
import { zoneLegend } from '../../activities/data/cardio-view';

type Zone = { id: string | number; name: string; minBpm: number; maxBpm: number };

/**
 * One row per heart-rate zone under the Time in Zones chart. Each bar takes its zone's colour from
 * `zoneLegend`, the same key the chart shows, so row, chart and key cannot drift apart.
 */
export function timeInZoneRows(zones: readonly Zone[], sums: readonly number[], colors: readonly string[]) {
  const key = zoneLegend(colors);
  const total = sums.reduce((sum, value) => sum + value, 0);
  return zones.map((zone, index) => ({
    id: zone.id,
    name: zone.name,
    range: `${zone.minBpm}–${Number.isFinite(zone.maxBpm) ? Math.round(zone.maxBpm) : 'max'} bpm`,
    minutes: sums[index] / 60,
    fraction: total ? sums[index] / total : 0,
    color: (key[index] as { color: string }).color,
  }));
}

type ZoneDay = { day: string; seconds: readonly number[] };

/**
 * A position for every day of the window, oldest first, ending on `today` (the user's local day).
 * The server drops days with no heart rate, so a day it did not return gets zero seconds and an
 * empty bar rather than its neighbours closing up around it (#4416).
 */
export function zoneWindowDays(today: string, length: number, returned: readonly ZoneDay[]) {
  const byDay = new Map(returned.map((entry) => [entry.day, entry.seconds]));
  return Array.from({ length }, (_, index) => {
    const day = shiftDateStr(today, index - (length - 1));
    const seconds = byDay.get(day);
    return { day, seconds: seconds ?? [0, 0, 0, 0, 0], hasData: seconds !== undefined };
  });
}

/** "3 of 7 days with heart rate", or null for a one-day window where the note would say nothing. */
export function zoneCoverageNote(days: readonly { hasData: boolean }[]) {
  if (days.length < 2) return null;
  return `${days.filter((day) => day.hasData).length} of ${days.length} days with heart rate`;
}
