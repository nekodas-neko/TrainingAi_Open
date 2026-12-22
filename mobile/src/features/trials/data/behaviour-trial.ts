import {
  aboveBelowOwnMedian,
  behaviourInsight,
  morningsByDate,
  type DayNumber,
  MIN_DAYS_EACH_SIDE,
  type GroupComparison,
} from '@trainingai/shared/health/behaviour-insights';
import { notEnough } from './not-enough';
import { formatFixed } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { z } from 'zod';

type Row = { date: string; [field: string]: unknown };

/**
 * What the trials can compare. A behaviour is a number the person logs, split at their own usual (middle) amount. The
 * rows come from two reads: the year of body rows the app already reads (`year-rows.ts`), and the 90 days
 * of evening check-in answers, supplements taken and daily scores from `/api/behaviour-days`
 * (`behaviourDaysSpec`, #4616). A behaviour with `from: 'days'` is only there when that read answered.
 * The check-in answers are the 1 to 5 scales as logged, so "more than usual" is a higher answer.
 */
export const BEHAVIOURS = [
  { key: 'steps', field: 'steps', label: 'Steps', high: 'More steps than usual', plan: 'Walk more', unit: 'steps', from: 'body' },
  { key: 'water', field: 'waterMl', label: 'Water', high: 'More water than usual', plan: 'Drink more water', unit: 'ml', from: 'body' },
  { key: 'protein', field: 'protein', label: 'Protein', high: 'More protein than usual', plan: 'Eat more protein', unit: 'g', from: 'body' },
  { key: 'lateMeal', field: 'lateHeavyMeal', label: 'Late heavy meal answer', high: 'Heavier late meals than usual', plan: 'Skip heavy late meals', unit: 'out of 5', from: 'days' },
  { key: 'hydrationAnswer', field: 'hydration', label: 'Hydration answer', high: 'Drank less than usual (higher check-in answer)', plan: 'Drink enough through the day', unit: 'out of 5', from: 'days' },
  { key: 'sat', field: 'barelyMoved', label: 'Barely moved answer', high: 'Sat more than usual (higher check-in answer)', plan: 'Move more through the day', unit: 'out of 5', from: 'days' },
  { key: 'supplements', field: 'supplementsTaken', label: 'Supplements taken', high: 'More supplements than usual', plan: 'Take your supplements', unit: 'supplements', from: 'days' },
] as const;
export type BehaviourKey = (typeof BEHAVIOURS)[number]['key'];

/** The morning readings a behaviour is compared with. Resting heart rate and HRV are in the same rows. */
export const MORNING_METRICS = [
  { key: 'rhr', field: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm', from: 'body' },
  { key: 'hrv', field: 'hrvMs', label: 'HRV', unit: 'ms', from: 'body', hint: 'HRV (beat-to-beat variation)' },
  { key: 'readiness', field: 'readinessScore', label: 'Readiness score', unit: 'points', from: 'days' },
  { key: 'sleepScore', field: 'sleepScore', label: 'Sleep score', unit: 'points', from: 'days' },
] as const;
export type MetricKey = (typeof MORNING_METRICS)[number]['key'];

/** What the person can pick: the rows the phone holds decide, so an older server leaves the new ones off. */
export const behavioursFor = (hasDays: boolean) => BEHAVIOURS.filter((entry) => hasDays || entry.from === 'body');
/** A chip option for a morning reading: its label, and for jargon a spoken hint that says what it is. */
export const metricOption = (entry: { key: MetricKey; label: string; hint?: string }) => ({
  label: entry.label,
  value: entry.key,
  accessibilityHint: entry.hint,
});
export const metricsFor = (hasDays: boolean) => MORNING_METRICS.filter((entry) => hasDays || entry.from === 'body');

/** `/api/behaviour-days`: the last 90 local days, one row each. Saved under a key with no date, held within the local day. */
export const behaviourDaysSpec = {
  path: '/api/behaviour-days',
  query: { days: '90' },
  ttl: 1_800_000,
  holdWithinDay: true,
  schema: z.object({
    days: z.array(
      z
        .object({
          date: z.string(),
          lateHeavyMeal: z.number().nullish(),
          hydration: z.number().nullish(),
          barelyMoved: z.number().nullish(),
          supplementsTaken: z.number().nullish(),
          readinessScore: z.number().nullish(),
          sleepScore: z.number().nullish(),
          /** #4879: the morning check-in, 1 = best … 5 = worst as stored. An older server sends none of these. */
          perceivedRecovery: z.number().nullish(),
          perceivedRecoveryTouched: z.boolean().nullish(),
          sleepQualityFeel: z.number().nullish(),
          sleepQualityFeelTouched: z.boolean().nullish(),
          illnessContext: z.enum(['sick', 'alcohol', 'poor_sleep']).nullish().catch(null),
          hasMorningCheckin: z.boolean().nullish(),
        })
        .passthrough(),
    ),
    /** #4766: counts of local days, for Data coverage. A server that does not send it, or sends it malformed, gives null. */
    coverage: z
      .object({
        from: z.string(),
        to: z.string(),
        morningCheckinDays: z.number().int().min(0),
        ratedSetDays: z.number().int().min(0),
        feltDays: z.number().int().min(0),
      })
      .nullish()
      .catch(null),
  }),
};
export type BehaviourDayRow = z.infer<typeof behaviourDaysSpec.schema>['days'][number];

/**
 * The body rows with the days read's fields laid on the same dates. A day only the days read holds still
 * gets a row. Null when the body rows failed (the trial shows a failure, not an empty history); with no
 * days read, the body rows as they are.
 */
export function trialRows(body: readonly Row[] | null, days: readonly BehaviourDayRow[] | null | undefined): Row[] | null {
  if (!body) return null;
  if (!days || days.length === 0) return [...body];
  const byDate = new Map<string, Row>(body.map((row) => [row.date, row]));
  for (const day of days) byDate.set(day.date, { ...(byDate.get(day.date) ?? { date: day.date }), ...day });
  return [...byDate.values()];
}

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
/** With the days read answering, what is still left out. */
export const NOT_INCLUDED_WITH_DAYS =
  'Mood logs, alcohol, caffeine and meal times are not in what the phone reads yet, so they are not here.';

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
      headline: `${notEnough('days', Math.min(comparison.withCount, comparison.withoutCount), MIN_DAYS_EACH_SIDE, 'on each side')}`,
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
export function behaviourRows(rows: readonly Row[], metric: MetricKey, today: string, hasDays = false) {
  const morning = morningReadings(rows, metric);
  const metricDef = metricByKey(metric)!;
  return behavioursFor(hasDays).map((behaviour) => {
    const split = aboveBelowOwnMedian(dayNumbers(rows, behaviour.field), today);
    const comparison = behaviourInsight(split.days, morning, today);
    const shown = comparisonLines(comparison, metricDef.unit, { with: 'With', without: 'Without' });
    return {
      key: behaviour.key,
      title: behaviour.high,
      rule:
        split.median === null
          ? `No ${behaviour.label.toLowerCase()} logged in the last 90 days.`
          : `“With” is a day above your usual (middle) amount, ${formatFixed(split.median, 0)} ${behaviour.unit}; “without” is a day below it. The reading is the next morning’s ${metricDef.label.toLowerCase()}.`,
      ...shown,
    };
  });
}
