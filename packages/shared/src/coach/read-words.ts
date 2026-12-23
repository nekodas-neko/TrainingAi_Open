/**
 * #4451. What the waiting line calls each thing the Coach reads: one entry per read tool, plus web search.
 * A root test fails when the route gains a read tool with no words here; a phone on an older build shows
 * {@link READ_FALLBACK_WORDS} for one it has never heard of.
 */
export const COACH_READ_WORDS: Record<string, string> = {
  getWorkoutsByExercise: 'your workouts',
  getTrendSeries: 'your trends',
  getRecoveryData: 'your recovery',
  getRecoveryVsPerformance: 'your recovery',
  getPersonalRecords: 'your records',
  getNutritionDay: 'your food log',
  getEnergyBalance: 'your energy balance',
  getMealPlan: 'your meal plan',
  getDayCheckins: 'your check-ins',
  getReadinessExplanation: 'your readiness',
  getDayOfWeekTrends: 'your training days',
  getPlateauReport: 'your strength trends',
  getProgressVsPast: 'your progress',
  getTrainingLoadRisk: 'your training load',
  getWorkoutHrTrends: 'your workout heart rate',
  getHrRecoveryProfile: 'your heart rate recovery',
  getMilestones: 'your totals',
  getProgramStructure: 'your program',
  getGoalsAndInjuries: 'your goals',
  getExerciseContext: 'your exercise log',
  findSwapCandidates: 'other exercises',
  google_search: 'the web',
}

export const READ_FALLBACK_WORDS = 'your data'

/** "Looking at your recovery and your workouts…", for the tools being read, in the order they were asked. */
export function readingLine(toolNames: readonly string[]): string {
  const known = toolNames.flatMap(name => (Object.hasOwn(COACH_READ_WORDS, name) ? [COACH_READ_WORDS[name]] : []))
  const words = [...new Set(known.length ? known : [READ_FALLBACK_WORDS])]
  // Past three the line would wrap on a phone, so the rest are "more".
  const named = words.length > 3 ? [...words.slice(0, 2), 'more'] : words
  const joined = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`
  return `Looking at ${joined}…`
}
