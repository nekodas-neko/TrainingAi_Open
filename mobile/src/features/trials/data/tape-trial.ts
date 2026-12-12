import { z } from 'zod';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatFixed } from '@trainingai/shared/format/number';
import { bodySchema, bodySpec } from '../../health/data/models';

/** The six tape measurements `body_metrics` holds, in the order they are shown. */
export const TAPE_MEASURES = [
  { key: 'waistCm', label: 'Waist' },
  { key: 'chestCm', label: 'Chest' },
  { key: 'armCm', label: 'Arm' },
  { key: 'thighCm', label: 'Thigh' },
  { key: 'hipCm', label: 'Hip' },
  { key: 'neckCm', label: 'Neck' },
] as const;
export type TapeKey = (typeof TAPE_MEASURES)[number]['key'];

/**
 * The year of body rows `/api/body-metadata?overview=1` returns, the read the server keeps for the
 * rows themselves (the phone's own Body view asks for the newest value per metric instead, #4481, so
 * the saved copy here is not swept with it). `days=30` is that route's own default for the weight
 * trend, sent so this view has a key of its own; the answer is the same.
 */
export const tapeSpec = (date: string) => {
  const base = bodySpec(date);
  return {
    ...base,
    query: { overview: '1', days: '30' },
    ttl: 1_800_000,
    schema: base.schema.extend({ measuredOverview: z.array(bodySchema).nullish() }),
  };
};

type Row = { date: string; [field: string]: unknown };

export type TapePoint = { date: string; value: number };

/** One measurement's readings, oldest first, one per day, leaving out an absent or impossible value. */
export function tapeSeries(rows: readonly Row[], key: TapeKey): TapePoint[] {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) byDate.set(row.date, value);
  }
  return [...byDate.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export const cmText = (value: number) => `${formatFixed(value, 1)} cm`;

function changeText(first: TapePoint, last: TapePoint): string | null {
  if (first.date === last.date) return null;
  const diff = Math.round((last.value - first.value) * 10) / 10;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  return `${sign}${formatFixed(Math.abs(diff), 1)} cm since ${formatDateDisplay(first.date, 'short')}`;
}

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/**
 * The charts for the measurements that have a reading. The x of a point is its day, so readings a
 * month apart sit a month apart. The axis names the first date, the middle one and the last.
 */
export function tapeView(rows: readonly Row[]) {
  return TAPE_MEASURES.flatMap(({ key, label }) => {
    const series = tapeSeries(rows, key);
    if (series.length === 0) return [];
    const first = series[0];
    const last = series[series.length - 1];
    const middle = series.length > 2 ? Math.floor((series.length - 1) / 2) : -1;
    return [
      {
        key,
        label,
        readings: series.length,
        latest: cmText(last.value),
        latestDate: formatDateDisplay(last.date, 'short'),
        change: changeText(first, last),
        // A chart needs two readings to be a line.
        points:
          series.length > 1
            ? series.map((point) => ({
                label: point.date,
                value: point.value,
                x: dayNumber(point.date) - dayNumber(first.date),
              }))
            : null,
        axisLabels: series.map((point, index) =>
          index === 0 || index === series.length - 1 || index === middle
            ? formatDateDisplay(point.date, 'short')
            : '',
        ),
      },
    ];
  });
}
