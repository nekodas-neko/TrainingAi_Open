// The one table of the names a route gives a read it lost (#4579), after #4547 (`lostReads`).
//
// A name is a short plain word for what could not be read, never a table or function name. It goes in a
// route's `degraded` list, in the report a lost read leaves in `error_events`, and in the server's own checks
// (`stopsAStoredRow`, `INTAKE_READS`). Every `settle`, `lost`, `failed.add`, `soft` and `onDegraded` call takes
// its name from here, and `lib/__tests__/read-names-4579.test.ts` fails when a string literal is passed instead,
// so one repository read cannot go by two names and one name cannot quietly come to mean a second read.
//
// ─ Names an installed phone looks up: do not rename, whatever else moves ────────────────────────────────
// `mobile/src/features/health/data/held-body.ts` (`READ_FIGURES`) keeps a held body-metadata figure by the
// name of the read that lowered it, and `WorkoutJournalStore` asks `isMarkedFor(answer, 'starting estimates')`.
// A phone built before this change still holds those tables, so these ten stay exactly as they are
// (`PHONE_MATCHED_READS`, guarded by a test that reads the phone's own table):
//   food · weekly food · activity · workouts · heart rate · movement · weight history · body fat ·
//   meal estimates · starting estimates
// Every other name is read by no phone (an answer's `degraded` is a list the phone only measures the length of).
//
// ─ One read, one name; one name, one read ─────────────────────────────────────────────────────────────────
// What changed in #4579 (before → after), on routes no phone matches on:
//   cardio-week `steps` (listBodyMetrics)                  → `body metrics`   (energy balance, day screen)
//   health trends `food log` (listFoodLogsSummary)         → `food`           (energy balance)
//   nutrition-goals `activity logs` (listActivityLogs)     → `activity`       (energy balance, body metadata)
//   nutrition-goals `body fat calibration`, achievements `body-fat calibration` → `body fat`
//   achievements `workout heart rates` (getAvgBpmBySession) → `heart rate`    (body metadata, energy balance)
//   achievements `budget activities` (budgetMovement)      → `movement`      (body metadata, readiness)
//   body battery `step goal` (getUserGoals)                → `goals`
//   shadow readiness `recovery hours`                      → `overnight recovery`
//   walking plan `user` (getUserById)                      → `profile`
//   running plan context `sleep sessions`                  → `sleep`
// And `heart rate`, which named three reads, is split: the workouts' average heart rates keep `heart rate`
// (the phone looks it up), the day's heart-rate trace (day screen, walking plan) is `heart rate trace`, and
// the observed heart rate over a window (cardio week) is `observed heart rate`.
export const READ = {
  // Phone-matched (see above).
  food: 'food',
  weeklyFood: 'weekly food',
  activity: 'activity',
  workouts: 'workouts',
  heartRate: 'heart rate',
  movement: 'movement',
  weightHistory: 'weight history',
  bodyFat: 'body fat',
  mealEstimates: 'meal estimates',
  startingEstimates: 'starting estimates',

  // Everything else.
  activityHeartRate: 'activity heart rate',
  activityRecheck: 'activity re-check',
  activityScore: 'activity score',
  bodyMetrics: 'body metrics',
  calorieBudgets: 'calorie budgets',
  checkIns: 'check-ins',
  daytimeStress: 'daytime stress',
  doses: 'doses',
  energyBalance: 'energy balance',
  eveningBefore: 'evening before',
  fibre: 'fibre',
  fitnessTests: 'fitness tests',
  foodChanges: 'food changes',
  goals: 'goals',
  heartHealthDays: 'heart health days',
  heartRateProfile: 'heart rate profile',
  heartRateTrace: 'heart rate trace',
  lastHardRunActivity: 'last hard run activity',
  loggingCompleteness: 'logging completeness',
  measuredRmr: 'measured RMR',
  moodLogs: 'mood logs',
  morningCheckIns: 'morning check-ins',
  observedHeartRate: 'observed heart rate',
  olderSleep: 'older sleep',
  overnightRecovery: 'overnight recovery',
  planMealAnswers: 'plan meal answers',
  prescribedRuns: 'prescribed runs',
  profile: 'profile',
  program: 'program',
  programDeload: 'program deload',
  readiness: 'readiness',
  recoveryContributors: 'recovery contributors',
  restDays: 'rest days',
  restingHeartRate: 'resting heart rate',
  restingHeartRateVersion: 'resting heart rate version',
  restingRate: 'resting rate',
  runningPlan: 'running plan',
  runs: 'runs',
  scores: 'scores',
  sleep: 'sleep',
  switchDay: 'switch day',
  targets: 'targets',
  todaysWorkouts: "today's workouts",
  treadmillSteps: 'treadmill steps',
  walks: 'walks',
  wear: 'wear',
  yesterdaysActivity: "yesterday's activity",
  zoneMinutes: 'zone minutes',
} as const

export type ReadName = (typeof READ)[keyof typeof READ]

/** The names an installed phone looks up (see the head of this file). Never rename one. */
export const PHONE_MATCHED_READS: readonly ReadName[] = [
  READ.food, READ.weeklyFood, READ.activity, READ.workouts, READ.heartRate, READ.movement,
  READ.weightHistory, READ.bodyFat, READ.mealEstimates, READ.startingEstimates,
]
