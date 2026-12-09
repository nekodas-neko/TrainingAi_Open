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
