import { z } from 'zod';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';

/**
 * Where your protein comes from (#4782): the top foods by grams of protein and of fibre over the last 30 days, each
 * with its share of the total. The server merges foods by `foodItemIdentityKey`, multiplies by each log's
 * `quantity_multiplier`, leaves deleted logs out and ends the window yesterday (today is still being logged, as in
 * counted days); this file only words what it sent. A share is of the whole total, not of the ten shown.
 */
export const SOURCE_DAYS = 30;

const source = z.object({
  name: z.string(),
  brand: z.string().nullable(),
  grams: z.number().finite(),
  sharePct: z.number().finite(),
  logs: z.number().int().nonnegative(),
});
export const foodSourcesSpec = {
  path: '/api/trials/food-sources',
  query: { days: String(SOURCE_DAYS) },
  ttl: 300_000,
  // The totals are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    from: z.string(),
    to: z.string(),
    days: z.number().int().nonnegative(),
    protein: z.object({ totalG: z.number().finite(), top: z.array(source) }),
    fibre: z.object({ totalG: z.number().finite(), top: z.array(source), logsWithoutFibre: z.number().int().nonnegative() }),
  }),
};
export type FoodSourcesAnswer = z.infer<typeof foodSourcesSpec.schema>;
export type SourceRow = z.infer<typeof source>;

export type Nutrient = 'protein' | 'fibre';
export const NUTRIENT_LABEL: Record<Nutrient, string> = { protein: 'Protein', fibre: 'Fibre' };

const grams = (g: number) => `${formatCount(g, { decimals: g < 10 ? 1 : 0 })} g`;
const percent = (pct: number) => `${pct > 0 && pct < 1 ? '<1' : formatCount(pct)}%`;
const nameOf = (row: SourceRow) => (row.brand ? `${row.name} (${row.brand})` : row.name);

export type FoodRow = { key: string; name: string; text: string; spoken: string };

/** One food as it shows and as TalkBack reads it, with its rank, grams, share and log count. */
export function foodRows(nutrient: Nutrient, rows: readonly SourceRow[]): FoodRow[] {
  return rows.map((row, index) => ({
    key: `${index}:${nameOf(row)}`,
    name: nameOf(row),
    text: `${grams(row.grams)} · ${percent(row.sharePct)}`,
    spoken: `${index + 1}, ${nameOf(row)}: ${grams(row.grams)} of ${nutrient}, ${percent(row.sharePct)} of the total, from ${plural(row.logs, 'log', 'logs')}`,
  }));
}

/** "1,240 g of protein over 25 complete days. Shares are of that whole total." The day count is the label's count. */
export function totalLine(nutrient: Nutrient, totalG: number, days: number): string {
  return `${grams(totalG)} of ${nutrient} over ${plural(days, 'complete day', 'complete days')}. Shares are of that whole total.`;
}

export function hasAny(answer: FoodSourcesAnswer): boolean {
  return answer.protein.top.length > 0 || answer.fibre.top.length > 0;
}

export function fibreGapLine(answer: FoodSourcesAnswer): string | null {
  const n = answer.fibre.logsWithoutFibre;
  return n > 0 ? `${plural(n, 'log', 'logs')} had no fibre value stored, so ${n === 1 ? 'it adds' : 'they add'} nothing to fibre.` : null;
}

export const FOOD_SOURCES_BASIS = `The last ${SOURCE_DAYS} days up to yesterday. Foods that are the same food are added together, grams follow the amount you logged, and deleted logs are left out. Only days marked complete count, by the rule the counted days use, so a day you logged in part or not at all is not in it. Nothing in the app reads it.`;
