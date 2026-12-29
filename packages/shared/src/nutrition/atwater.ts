/**
 * The Atwater factors — the calories in a gram of each macronutrient.
 *
 * LB-9: these were written out longhand in four places. `calorie-balance.ts` had a `KCAL_PER_G`
 * that was not exported, `goal-recommendation.ts` hardcoded `* 4` / `* 9` at four call sites, and
 * `components/nutrition/macro-energy.ts` declared its own because it could not reach either.
 *
 * Its own module rather than an export from `calorie-balance.ts`, which is what the entry
 * suggested: a component that wants two numbers should not have to import a day's worth of
 * calorie-budget maths to get them. Six lines with no dependencies can be imported from anywhere,
 * which is the property that stops a fifth copy appearing the next time something needs them.
 *
 * Not configurable. These are physiological constants, not tuning.
 */
export const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const

/** #5267. Alcohol is not a macro (no target, no column), so it sits beside the three, not among them. */
export const KCAL_PER_ALCOHOL_G = 7

/** What a macro split costs in calories, by Atwater. The one definition (#4255); the macro wrappers
 *  in `calorie-balance.ts`, `macro-energy.ts` and `goal-recommendation.ts` all call it. */
export function macroKcal(m: { proteinG: number; carbsG: number; fatG: number }): number {
  return m.proteinG * KCAL_PER_G.protein + m.carbsG * KCAL_PER_G.carbs + m.fatG * KCAL_PER_G.fat
}
