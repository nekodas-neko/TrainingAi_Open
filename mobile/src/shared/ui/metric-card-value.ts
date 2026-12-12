/** What the Health tab says for an empty reading; the same words its other cards use. */
export const NOT_RECORDED = 'Not recorded';

/** The app's absent-value glyph, as `metricValue` and `formatWaterMl` return it. */
const ABSENT = '—';

/**
 * The text and unit a metric card prints. Once the caller says its read has `answered`, an empty
 * reading (null or the absent glyph) says "Not recorded" with no unit after it, so a card never
 * reads "— km" (#4416). Before that, or for a caller that does not say, the card prints what it
 * always did: the value, or a dash, with its unit; a figure still on its way is not "not recorded".
 */
export function metricCardValue(
  value: string | null | undefined,
  unit?: string,
  answered = false,
): { text: string; unit: string | undefined; empty: boolean } {
  const empty = value == null || value === ABSENT;
  if (!answered || !empty) return { text: value ?? ABSENT, unit, empty: false };
  return { text: NOT_RECORDED, unit: undefined, empty: true };
}
