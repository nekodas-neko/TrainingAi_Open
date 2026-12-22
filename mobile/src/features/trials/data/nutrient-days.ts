import { z } from 'zod';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';

/**
 * The one read behind both nutrition Trials of #4913: per local day the fibre, sugar, sodium and saturated fat the
 * person logged, and the average calories of each meal slot. The server sums live logs of this account and keeps a
 * nutrient no food had a value for as `null`; this file only words what it sent. It judges nothing.
 */
export const NUTRIENT_DAYS = 30;

const value = z.object({ total: z.number().finite().nullable(), logsWithValue: z.number().int().nonnegative() });
export const nutrientDaysSpec = {
  path: '/api/trials/nutrient-days',
  query: { days: String(NUTRIENT_DAYS) },
  ttl: 300_000,
  // The sums are these trials' own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    from: z.string(),
    to: z.string(),
    days: z.array(
      z.object({ date: z.string(), logs: z.number().int().nonnegative(), fibre: value, sugar: value, sodium: value, satFat: value }),
    ),
    slots: z.array(z.object({ name: z.string(), avgKcal: z.number().finite(), days: z.number().int().positive() })),
  }),
};
export type NutrientDaysAnswer = z.infer<typeof nutrientDaysSpec.schema>;
export type NutrientDay = NutrientDaysAnswer['days'][number];
export type Slot = NutrientDaysAnswer['slots'][number];

const NUTRIENTS = [
  { key: 'fibre', label: 'Fibre', unit: 'g' },
  { key: 'sugar', label: 'Sugar', unit: 'g' },
  { key: 'sodium', label: 'Sodium', unit: 'mg' },
  { key: 'satFat', label: 'Saturated fat', unit: 'g' },
] as const;

const amount = (n: number, unit: string) => `${formatCount(n, { decimals: unit === 'g' && n < 10 ? 1 : 0 })} ${unit}`;

export type DayRow = { key: string; title: string; lines: string[]; spoken: string };

/** The day's four lines: each nutrient's total and how many of the day's foods had a value, or "not recorded". */
export function dayLines(day: NutrientDay): string[] {
  return NUTRIENTS.map(({ key, label, unit }) => {
    const v = day[key];
    if (v.total === null || v.logsWithValue === 0) return `${label}: not recorded`;
    return `${label}: ${amount(v.total, unit)} (${v.logsWithValue} of ${plural(day.logs, 'food', 'foods')} had a value)`;
  });
}

/** Days with at least one logged food, newest first. A day with no food logged is left out and counted by `emptyDays`. */
export function dayRows(answer: NutrientDaysAnswer): DayRow[] {
  return answer.days
    .filter((day) => day.logs > 0)
    .reverse()
    .map((day) => {
      const title = formatDateDisplay(day.date, 'weekday-date');
      const none = NUTRIENTS.every(({ key }) => day[key].total === null);
      const lines = none ? ['None of these four nutrients is recorded on this day’s foods.'] : dayLines(day);
      return { key: day.date, title, lines, spoken: `${title}. ${lines.join('. ')}` };
    });
}

export function emptyDays(answer: NutrientDaysAnswer): number {
  return answer.days.filter((day) => day.logs === 0).length;
}

export function emptyDaysLine(n: number): string | null {
  return n > 0 ? `${plural(n, 'day', 'days')} in this window had no food logged and ${n === 1 ? 'is' : 'are'} not shown.` : null;
}

export function hasNutrientDays(answer: NutrientDaysAnswer): boolean {
  return answer.days.some((day) => day.logs > 0);
}

export const NUTRIENT_DAYS_BASIS = `The last ${NUTRIENT_DAYS} days up to yesterday. Each total adds up the amount stored for each food times the amount you logged, and deleted logs are left out. A food with no stored value for a nutrient adds nothing to it and is not counted as zero. Nothing in the app reads it.`;
