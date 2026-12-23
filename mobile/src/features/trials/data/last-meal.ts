import { z } from 'zod';
import { shiftDateStr, normalizeDateParamIso } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { bpm, figureText, minutes, ms, withheldLine } from './group-text';

/**
 * Last meal to bedtime (#4738): for the last 30 nights, the gap between the last food eaten that evening and
 * the sleep start, in three buckets (under 2 h, 2 to 4 h, over 4 h), with per bucket the nights, the sleep onset
 * latency, the lowest heart rate and the HRV. `/api/trials/meal-sleep` pairs each measured night with the food
 * eaten (the stored eaten time, not when the row was made) between midday and the sleep start. A night with no
 * evening food, or with no measured sleep, is left out and counted. Association only; it advises nothing.
 */
export const NIGHTS = 30;
export const HOUR_MS = 3_600_000;

export const mealSleepSpec = {
  path: '/api/trials/meal-sleep',
  query: { nights: String(NIGHTS) },
  ttl: 300_000,
  // The nights are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    nights: z.array(
      z.object({
        date: z.string(),
        sleepStart: z.string(),
        lastMealAt: z.string().nullable(),
        onsetLatencySec: z.number().finite().nullable(),
        lowestHeartRate: z.number().finite().nullable(),
        averageHrvMs: z.number().finite().nullable(),
      }),
    ),
  }),
};
export type MealNight = z.infer<typeof mealSleepSpec.schema>['nights'][number];

export const GAPS = ['under2', 'twoToFour', 'over4'] as const;
export type Gap = (typeof GAPS)[number];
export const GAP_LABEL: Record<Gap, string> = { under2: 'Under 2 h', twoToFour: '2 to 4 h', over4: 'Over 4 h' };
type Metric = 'latency' | 'lowestHr' | 'hrv' | 'sleep';

/** Hours between the last food and the sleep start: 2 h and 4 h themselves are in the middle bucket. */
export function gapBucket(gapMs: number): Gap {
  return gapMs < 2 * HOUR_MS ? 'under2' : gapMs <= 4 * HOUR_MS ? 'twoToFour' : 'over4';
}

const positive = (v: number | null): number | null => (v !== null && Number.isFinite(v) && v > 0 ? v : null);

export type LastMeal = {
  groups: GroupResult<Gap, Metric>[];
  /** Nights in the window with measured sleep. */
  measured: number;
  noFood: number;
  noSleep: number;
};

/** `hours` is each date's sleep in hours, from the sleep nights, where the screen has read them. */
export function lastMeal(nights: readonly MealNight[], today: string, hours: ReadonlyMap<string, number> = new Map()): LastMeal {
  const from = shiftDateStr(today, -NIGHTS);
  const seen = new Set<string>();
  const rows: { group: Gap; values: Record<Metric, number | null> }[] = [];
  let noFood = 0;
  for (const n of nights) {
    const date = normalizeDateParamIso(n.date);
    if (!date || date <= from || date > today || seen.has(date)) continue;
    seen.add(date);
    const start = new Date(n.sleepStart).getTime();
    const meal = n.lastMealAt === null ? NaN : new Date(n.lastMealAt).getTime();
    if (Number.isNaN(start) || Number.isNaN(meal) || meal > start) {
      noFood += 1;
      continue;
    }
    rows.push({
      group: gapBucket(start - meal),
      values: {
        latency: n.onsetLatencySec === null ? null : positive(n.onsetLatencySec / 60),
        lowestHr: positive(n.lowestHeartRate),
        hrv: positive(n.averageHrvMs),
        sleep: hours.get(date) ?? null,
      },
    });
  }
  return {
    groups: groupedComparison(rows, GAPS, ['latency', 'lowestHr', 'hrv', 'sleep'] as const),
    measured: seen.size,
    noFood,
    noSleep: Math.max(0, NIGHTS - seen.size),
  };
}

/** One bucket read whole, for the screen and for TalkBack. */
export function gapLines(g: GroupResult<Gap, Metric>): { title: string; lines: string[]; label: string } {
  const title = `Last meal ${GAP_LABEL[g.group].toLowerCase()} before bed`;
  if (!g.enough) {
    const lines = [withheldLine(g.days, 'nights')];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const nights: [string, string] = ['night', 'nights'];
  const lines = [
    `Time to fall asleep: ${figureText(g.metrics.latency, nights, minutes)}`,
    `Lowest heart rate: ${figureText(g.metrics.lowestHr, nights, bpm)}`,
    `HRV: ${figureText(g.metrics.hrv, nights, ms)}`,
  ];
  return { title, lines, label: `${title}, ${plural(g.days, 'night', 'nights')}. ${lines.join('. ')}.` };
}

/** "12 nights left out: no evening food logged." and "3 nights left out: no measured sleep." */
export function leftOutLines(r: LastMeal): string[] {
  const out: string[] = [];
  if (r.noFood > 0) out.push(`${plural(r.noFood, 'night', 'nights')} left out: no evening food logged.`);
  if (r.noSleep > 0) out.push(`${plural(r.noSleep, 'night', 'nights')} left out: no measured sleep.`);
  return out;
}

