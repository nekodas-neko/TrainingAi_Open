/**
 * DOTS points: a powerlifting total scaled by body weight, so lifters of different sizes and sexes can be set
 * side by side. DOTS = total (kg) × 500 ÷ (a + b·x + c·x² + d·x³ + e·x⁴), x the body weight in kg, with separate
 * constants for men and women. The formula is by Tim Konertz (BVDK, the German IPF member).
 *
 * SOURCE. The constants and the body-weight bounds are those of OpenPowerlifting's reference implementation,
 * `coefficients/src/dots.rs` in https://gitlab.com/openpowerlifting/opl-data (functions `dots_coefficient_men` and
 * `dots_coefficient_women`, read 2026-12-15 from a verbatim copy of that file, as GitLab was rate-limiting this
 * session): men a = -307.75076, b = 24.0900756, c = -0.1918759221, d = 0.0007391293, e = -0.0000010930, body weight
 * clamped to 40 to 210 kg; women a = -57.96288, b = 13.6175032, c = -0.1126655495, d = 0.0005158568,
 * e = -0.0000010706, clamped to 40 to 150 kg. (The code names them in the other order, highest power first.)
 * Worked examples that reproduce these figures are in `__tests__/dots.test.ts`, with where each is published.
 *
 * A comparison only: nothing in the app reads a DOTS figure (no score, plan or target). Never add or alter a
 * constant that the source does not publish.
 */
export type DotsSex = 'male' | 'female';

type Poly = readonly [number, number, number, number, number];

/** a, b, c, d, e: lowest power first. */
export const DOTS_COEFFICIENTS: Record<DotsSex, { poly: Poly; minBodyweightKg: number; maxBodyweightKg: number }> = {
  male: {
    poly: [-307.75076, 24.0900756, -0.1918759221, 0.0007391293, -0.000001093],
    minBodyweightKg: 40,
    maxBodyweightKg: 210,
  },
  female: {
    poly: [-57.96288, 13.6175032, -0.1126655495, 0.0005158568, -0.0000010706],
    minBodyweightKg: 40,
    maxBodyweightKg: 150,
  },
};

/** The polynomial's value at a body weight (before it divides 500), body weight clamped to the formula's bounds. */
export function dotsDenominator(sex: DotsSex, bodyweightKg: number): number {
  const { poly, minBodyweightKg, maxBodyweightKg } = DOTS_COEFFICIENTS[sex];
  const x = Math.min(maxBodyweightKg, Math.max(minBodyweightKg, bodyweightKg));
  return poly[0] + x * (poly[1] + x * (poly[2] + x * (poly[3] + x * poly[4])));
}

/** 500 ÷ the polynomial: what a total is multiplied by. */
export const dotsCoefficient = (sex: DotsSex, bodyweightKg: number) => 500 / dotsDenominator(sex, bodyweightKg);

/** DOTS points, unrounded; null unless the total and the body weight are positive, finite numbers. */
export function dotsPoints(sex: DotsSex, bodyweightKg: number, totalKg: number): number | null {
  if (![bodyweightKg, totalKg].every((n) => Number.isFinite(n) && n > 0)) return null;
  return dotsCoefficient(sex, bodyweightKg) * totalKg;
}
