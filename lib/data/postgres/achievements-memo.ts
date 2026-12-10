// #4480 step 2: the finished achievements result, kept per user until something that feeds it is
// written. The memo itself is `createUserReadMemo` (`user-read-memo.ts`); this file owns what fills it,
// how long an entry may live, and the list of tables whose writes empty it.
import type { AchievementsResult } from '@/lib/achievements'
import { createUserReadMemo } from './user-read-memo'

/**
 * Every table `computeAchievements`, `reconcileUserStats` and `pastDayCalorieBudgets` read, listed from
 * their code (the test `achievements-memo-tables.test.ts` runs the read and fails if a table it reads
 * is on neither this list nor `ACHIEVEMENT_DERIVED_TABLES`):
 *
 * - sessions and what they hold: `workout_sessions`, `exercise_logs`, `set_logs`, `personal_records`,
 *   `exercise_library` (the bodyweight check on a record), `workout_hr_stats` and `oura_heartrate`
 *   (a workout's average heart rate, which prices it in the budget)
 * - food: `food_logs`, `food_items`
 * - body and daily readings: `body_metrics`, `sleep_sessions`, `activity_logs`
 * - the budget's own inputs: `users` (profile and goals), `nutrition_targets`, `dexa_scans` and
 *   `body_metrics` (the calibration), `measured_rmr`, `oura_workouts`
 * - the rest-day allowance: `programs`, `schedules`, `schedule_days`, and `program_sessions`, whose
 *   deletion sets `schedule_days.session_id` to null through a foreign key (a training day stops
 *   counting) without a statement on `schedule_days`.
 */
export const ACHIEVEMENT_SOURCE_TABLES: readonly string[] = [
  'workout_sessions', 'exercise_logs', 'set_logs', 'personal_records', 'exercise_library',
  'workout_hr_stats', 'oura_heartrate', 'food_logs', 'food_items', 'body_metrics', 'sleep_sessions',
  'activity_logs', 'users', 'nutrition_targets', 'dexa_scans', 'measured_rmr', 'oura_workouts',
  'programs', 'schedules', 'schedule_days', 'program_sessions',
]

/** Read by the same code but rebuilt from the tables above on every fill, so a write to it carries no
 *  news: `reconcileUserStats` re-derives `user_stats` from the sessions and sets before anything reads it. */
export const ACHIEVEMENT_DERIVED_TABLES: readonly string[] = ['user_stats']

/**
 * Five minutes, the client's own lifetime for this read (`achievements:` in the app's cache). It is the
 * backstop for a write this process never sees (a script, a hand-run statement, a second instance),
 * so such a write can make the figure late by what the phone's own cache already allows. It is not what
 * keeps the workout summary right: the upload's own writes empty the memo before the read after it.
 */
export const ACHIEVEMENTS_MEMO_MAX_AGE_MS = 5 * 60_000

/** One entry per user, each a few KB. `key` is `<timezone>|<local date>`, so a result never outlives
 *  the local day it was computed on and a change of timezone is a miss. */
export const achievementsMemo = createUserReadMemo<AchievementsResult>(
  'achievements', { maxEntries: 64, maxAgeMs: ACHIEVEMENTS_MEMO_MAX_AGE_MS })

/** Forget everyone's entry, including a fill still running (it may have read before the write). */
export function dropAchievementsMemo(): void {
  achievementsMemo.clear()
}
