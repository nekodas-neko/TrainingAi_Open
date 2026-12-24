/**
 * One meal's targets as a meal-plan prompt states them. The one-meal route and the whole-day route
 * both use it, so the two cannot word the same four numbers differently (#5065).
 *
 * It formats what it is given and rounds nothing: the caller decides the precision.
 */
export function mealTargetsText(t: { calories: number; proteinG: number; carbsG: number; fatG: number }): string {
  return `${t.calories} kcal, ${t.proteinG}g protein, ${t.carbsG}g carbs, ${t.fatG}g fat`
}
