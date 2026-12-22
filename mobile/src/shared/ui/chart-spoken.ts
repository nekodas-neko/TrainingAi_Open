import { formatDateDisplay } from '@trainingai/shared/date-utils';

/** A series this long or shorter is read point by point; a longer one is summarised. */
export const SPOKEN_POINT_LIMIT = 12;

type SpokenPoint = { label: string; value: number | null };

const round = (value: number) => Math.round(value * 10) / 10;

/** A point's name as it is spoken: an ISO date reads as a date, a blank name is dropped. */
function spokenName(label: string): string {
  const name = label.trim();
  return /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(name) ? formatDateDisplay(name, 'short') : name;
}

/**
 * What a screen reader says for a line chart: the chart's name, then each reading with its unit;
 * above `SPOKEN_POINT_LIMIT` readings a summary (count, lowest, highest, latest) instead of every point.
 */
export function lineChartSpokenLabel(
  label: string,
  points: readonly SpokenPoint[],
  unit?: string,
): string {
  const readings = points.filter(
    (point): point is { label: string; value: number } =>
      point.value !== null && Number.isFinite(point.value),
  );
  if (readings.length === 0) return `${label}: no data`;
  const withUnit = (value: number) => `${round(value)}${unit ? ` ${unit}` : ''}`;
  if (readings.length > SPOKEN_POINT_LIMIT) {
    const values = readings.map((point) => point.value);
    let low = values[0];
    let high = values[0];
    for (const value of values) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    return `${label}: ${readings.length} readings, lowest ${withUnit(low)}, highest ${withUnit(high)}, latest ${withUnit(values[values.length - 1])}`;
  }
  const spoken = readings
    .map((point) => {
      const name = spokenName(point.label);
      return name ? `${name}: ${withUnit(point.value)}` : withUnit(point.value);
    })
    .join('; ');
  return `${label}: ${spoken}`;
}
