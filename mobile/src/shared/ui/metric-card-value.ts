/** What the Health tab says for an empty reading; the same words its other cards use. */
export const NOT_RECORDED = 'Not recorded';

/** The app's absent-value glyph, as `metricValue` and `formatWaterMl` return it. */
const ABSENT = '—';

/**
 * The text and unit a metric card prints. An empty reading (null or the absent glyph) says
 * "Not recorded" with no unit after it, so a card never reads "— km" (#4416).
 */
export function metricCardValue(
  value: string | null | undefined,
  unit?: string,
): { text: string; unit: string | undefined; empty: boolean } {
  const empty = value == null || value === ABSENT;
  return { text: empty ? NOT_RECORDED : value, unit: empty ? undefined : unit, empty };
}
