import { z } from 'zod';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { nutritionView, type NutritionState } from '../../nutrition/data/NutritionStore';

/**
 * Foods for the gap (#4821): the protein still to go today against the target the person already set, and below it
 * the foods and saved meals they have logged whose usual portion comes closest to that amount, most-logged first.
 * The target and today's protein are the two figures the Nutrition screen's day card shows (the scaled target the
 * energy read gives, else the stored one; today's logged protein), rounded to whole grams as it rounds them. The usual
 * portion is the median logged quantity over the last 60 days (`/api/trials/usual-foods`, because the phone holds only
 * the days that were opened). Only foods the person has logged at least twice count as having a usual portion.
 * Nothing is logged from here, no food is suggested that the person has not logged, and nothing advises.
 */
export const GAP_DAYS = 60;
/** A food or meal logged fewer times than this has no usual portion yet. */
export const MIN_LOGS = 2;
/** How many of the closest foods are listed. */
export const GAP_LIST = 8;

const food = z.object({
  name: z.string(),
  brand: z.string().nullable(),
  servingSizeG: z.number().finite(),
  usualQuantity: z.number().finite(),
  usualGrams: z.number().finite(),
  usualProteinG: z.number().finite(),
  logs: z.number().int().nonnegative(),
});
const meal = z.object({ name: z.string(), usualProteinG: z.number().finite(), logs: z.number().int().nonnegative() });
export const usualFoodsSpec = {
  path: '/api/trials/usual-foods',
  query: { days: String(GAP_DAYS) },
  ttl: 300_000,
  // The usual portions are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({ from: z.string(), to: z.string(), foods: z.array(food), meals: z.array(meal) }),
};
export type UsualFoodsAnswer = z.infer<typeof usualFoodsSpec.schema>;

export type ProteinGap =
  | { kind: 'unread' }
  | { kind: 'no-target' }
  | { kind: 'reached'; targetG: number; eatenG: number }
  | { kind: 'gap'; targetG: number; eatenG: number; toGoG: number };

/**
 * Today's protein against the target, from the nutrition store's view of today. `scaledTargetG` is the energy read's
 * scaled protein target (the one the day card uses first); without it the stored target. `totals` is null until the
 * day's logs are held, which is "unread", never zero.
 */
export function proteinGap(state: NutritionState, today: string, scaledTargetG?: number | null): ProteinGap {
  const view = nutritionView(state, today);
  if (!view.totals) return { kind: 'unread' };
  const target = scaledTargetG ?? view.targets.proteinG;
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return { kind: 'no-target' };
  const targetG = Math.round(target);
  const eatenG = Math.round(view.totals.proteinG);
  return eatenG >= targetG ? { kind: 'reached', targetG, eatenG } : { kind: 'gap', targetG, eatenG, toGoG: targetG - eatenG };
}

export type GapRow = { key: string; kind: 'food' | 'meal'; name: string; text: string; spoken: string; logs: number };

const g = (value: number) => `${formatCount(Math.round(value))} g`;
const nameOf = (row: { name: string; brand: string | null }) => (row.brand ? `${row.name} (${row.brand})` : row.name);

/**
 * The foods and saved meals nearest the gap: those logged at least twice with protein in their usual portion, the
 * 8 whose usual protein is closest to `toGoG` (ties to the more-logged), shown most-logged first. A saved meal is one
 * line. Empty when nothing qualifies.
 */
export function gapRows(answer: UsualFoodsAnswer, toGoG: number): GapRow[] {
  const candidates = [
    ...answer.foods
      .filter((row) => row.logs >= MIN_LOGS && row.usualProteinG > 0)
      .map((row) => ({
        key: `food:${nameOf(row)}:${row.servingSizeG}`,
        kind: 'food' as const,
        name: nameOf(row),
        protein: row.usualProteinG,
        logs: row.logs,
        portion: row.usualGrams > 0 ? `${g(row.usualGrams)}, ` : '',
      })),
    ...answer.meals
      .filter((row) => row.logs >= MIN_LOGS && row.usualProteinG > 0)
      .map((row) => ({ key: `meal:${row.name}`, kind: 'meal' as const, name: row.name, protein: row.usualProteinG, logs: row.logs, portion: '' })),
  ];
  return candidates
    .sort((a, b) => Math.abs(a.protein - toGoG) - Math.abs(b.protein - toGoG) || b.logs - a.logs || a.name.localeCompare(b.name))
    .slice(0, GAP_LIST)
    .sort((a, b) => b.logs - a.logs || a.name.localeCompare(b.name))
    .map((row) => {
      const label = row.kind === 'meal' ? `Saved meal ${row.name}` : row.name;
      const text = `${label}: ${row.portion}${g(row.protein)} protein, ${plural(row.logs, 'log', 'logs')}`;
      return { key: row.key, kind: row.kind, name: label, text, spoken: `${text}.`, logs: row.logs };
    });
}

/** "38 g to go (112 of 150 g)", or why there is no such line. */
export function gapLine(gap: ProteinGap): string {
  switch (gap.kind) {
    case 'unread':
      return 'Today’s food log could not be read.';
    case 'no-target':
      return 'No protein target is set. Set one in Nutrition and the protein still to go shows here.';
    case 'reached':
      return `Protein target reached: ${g(gap.eatenG)} of ${g(gap.targetG)}.`;
    case 'gap':
      return `${g(gap.toGoG)} to go (${formatCount(gap.eatenG)} of ${g(gap.targetG)}).`;
  }
}

export const FOOD_GAP_NOTE =
  'Foods and saved meals are only ones you have logged at least twice in the last 60 days, each at the amount you usually log it (the median). Nothing is logged from here, and the target is read, never changed.';
