import { spokenDurations } from '@trainingai/shared/format/units';

/** What a screen reader says for a metric tile: label, value, unit, caption, in that order. */
export function metricSpokenLabel(tile: {
  label: string;
  value: string | null;
  unit?: string;
  caption?: string;
}): string {
  const value = tile.value?.trim();
  const reading = value ? `${spokenDurations(value)}${tile.unit ? ` ${tile.unit}` : ''}` : 'no reading';
  return [`${tile.label}: ${reading}`, tile.caption?.trim()].filter(Boolean).join(', ');
}

/** One row of a key/value grid, as one spoken stop. */
export function keyValueSpokenLabel(row: { label: string; value: string }): string {
  return metricSpokenLabel({ label: row.label, value: row.value });
}
