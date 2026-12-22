/**
 * A day's protein in grams: what was logged in the app (`food_logs`) when anything was, otherwise
 * what an import wrote to `body_metrics` (Health Connect, MFP). One rule for `/api/body-metadata`
 * and `/api/health/trends`, so the Nutrition card and the Protein-per-kg trend never disagree.
 * `foodProteinG` is null/undefined for a day with no food logged; a logged day with 0 g is 0.
 */
export function dailyProteinG(
  foodProteinG: number | null | undefined,
  bodyProteinG: number | null | undefined,
): number | null {
  if (foodProteinG != null) return Math.round(foodProteinG * 10) / 10
  return bodyProteinG ?? null
}
