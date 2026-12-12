import {
  aboveBelowOwnMedian,
  behaviourInsight,
  morningsByDate,
  type DayNumber,
  type GroupComparison,
} from '@trainingai/shared/health/behaviour-insights';
import { formatFixed } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';

type Row = { date: string; [field: string]: unknown };

/**
 * What the trials can compare, from the year of body rows the app already reads (`year-rows.ts`). A
 * behaviour here is a number the person logs, split at their own median. Check-in answers, mood,
 * supplements, alcohol, caffeine and meal times are not in that read, and a new route is out of scope,
 * so they are left out (#4612 lists them for a later route).
 */
export const BEHAVIOURS = [
  { key: 'steps', field: 'steps', label: 'Steps', high: 'More steps than usual', plan: 'Walk more', unit: 'steps' },
  { key: 'water', field: 'waterMl', label: 'Water', high: 'More water than usual', plan: 'Drink more water', unit: 'ml' },
  { key: 'protein', field: 'protein', label: 'Protein', high: 'More protein than usual', plan: 'Eat more protein', unit: 'g' },
] as const;
export type BehaviourKey = (typeof BEHAVIOURS)[number]['key'];

/** The morning readings a behaviour is compared with. Resting heart rate and HRV are in the same rows. */
export const MORNING_METRICS = [
  { key: 'rhr', field: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm' },
  { key: 'hrv', field: 'hrvMs', label: 'HRV', unit: 'ms' },
] as const;
export type MetricKey = (typeof MORNING_METRICS)[number]['key'];

export const behaviourByKey = (key: string) => BEHAVIOURS.find((entry) => entry.key === key) ?? null;
export const metricByKey = (key: string) => MORNING_METRICS.find((entry) => entry.key === key) ?? null;
export const isBehaviourKey = (key: unknown): key is BehaviourKey => typeof key === 'string' && !!behaviourByKey(key);
export const isMetricKey = (key: unknown): key is MetricKey => typeof key === 'string' && !!metricByKey(key);

/** A logged number is a reading only above zero: a zero is a day nothing was recorded, not a result. */
export function dayNumbers(rows: readonly Row[], field: string): DayNumber[] {
  return rows.map((row) => {
    const value = row[field];
    return { date: row.date, value: typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null };
  });
}

export const morningReadings = (rows: readonly Row[], metric: MetricKey) =>
  morningsByDate(dayNumbers(rows, metricByKey(metric)!.field));

export const SAYS = 'An association, not proof. It changes nothing in your plan or your scores.';
export const NOT_INCLUDED =
  'Check-in answers, supplements, alcohol, caffeine and meal times are not in what the phone already reads, so they are not here yet.';

const signed = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '');

/** "61.2 bpm", one decimal, with the unit. */
export const metricText = (value: number, unit: string) => `${formatFixed(value, 1)} ${unit}`;

/** The two lines and the difference of one comparison, or the short count line when there are too few days. */
export function comparisonLines(
  comparison: GroupComparison,
  unit: string,
  names: { with: string; without: string },
) {
  const days = (count: number) => plural(count, 'day', 'days');
  if (!comparison.enough) {
    return {
      enough: false as const,
      headline: `Not enough days yet (${comparison.withCount} with, ${comparison.withoutCount} without)`,
      lines: [] as { label: string; text: string }[],
    };
  }
  const difference = comparison.difference;
  return {
    enough: true as const,
    headline: `${signed(difference)}${formatFixed(Math.abs(difference), 1)} ${unit} ${names.with.toLowerCase()} vs ${names.without.toLowerCase()}`,
    lines: [
      { label: names.with, text: `${metricText(comparison.withMean, unit)} · ${days(comparison.withCount)}` },
      { label: names.without, text: `${metricText(comparison.withoutMean, unit)} · ${days(comparison.withoutCount)}` },
      { label: 'Difference', text: `${signed(difference)}${metricText(Math.abs(difference), unit)}` },
    ],
  };
}

/** One row per behaviour: its next-morning comparison over the last 90 local days, and the median it is split at. */
export function behaviourRows(rows: readonly Row[], metric: MetricKey, today: string) {
  const morning = morningReadings(rows, metric);
  const metricDef = metricByKey(metric)!;
  return BEHAVIOURS.map((behaviour) => {
    const split = aboveBelowOwnMedian(dayNumbers(rows, behaviour.field), today);
    const comparison = behaviourInsight(split.days, morning, today);
    const shown = comparisonLines(comparison, metricDef.unit, { with: 'With', without: 'Without' });
    return {
      key: behaviour.key,
      title: behaviour.high,
      rule:
        split.median === null
          ? `No ${behaviour.label.toLowerCase()} logged in the last 90 days.`
          : `“With” is a day above your own median of ${formatFixed(split.median, 0)} ${behaviour.unit}; “without” is a day below it. The reading is the next morning’s ${metricDef.label.toLowerCase()}.`,
      ...shown,
    };
  });
}
