// #5019. The calorie goal the app uses: the nutrition target where one is set, else the profile's.
// The same precedence as `lib/health/energy-balance-service.ts`.
export function calorieGoalKcal(
  targets: { calories?: number | null } | null | undefined,
  goals: { calorieGoal?: number | null } | null | undefined,
): number | null {
  return targets?.calories ?? goals?.calorieGoal ?? null
}
