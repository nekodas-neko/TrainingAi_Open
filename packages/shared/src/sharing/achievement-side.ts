/**
 * Which side of a person each achievement is about (#4843). A friend is shown which achievements you have unlocked on
 * both sides; the figure behind one is sent only on the training side. Keyed by achievement id, so a new achievement
 * has to be given a side (`lib/__tests__/achievement-side-4843.test.ts` fails until it is).
 */
export type AchievementSide = 'health' | 'training'

const training = 'training'
const health = 'health'

export const ACHIEVEMENT_SIDE: Readonly<Record<string, AchievementSide>> = {
  first_session: training, sessions_10: training, sessions_25: training, sessions_50: training, sessions_100: training, sessions_250: training,
  volume_1k: training, volume_10k: training, volume_50k: training, volume_100k: training, volume_500k: training,
  sets_100: training, sets_1000: training, sets_5000: training,
  streak_7: training, streak_14: training, streak_30: training, streak_60: training,
  first_pr: training, prs_5: training, prs_10: training, prs_25: training,
  // When in the day you train is a daily-habit figure, so it counts as health.
  early_bird: health, early_bird_5: health, night_owl: health,
  months_3: training, months_6: training, months_12: training,
  food_first: health, food_streak_7: health, food_streak_30: health, calorie_goal_7: health, calorie_goal_30: health,
  sleep_first: health, sleep_streak_7: health, sleep_streak_30: health,
  weight_first: health, weight_30: health,
  steps_5k: health, steps_10k: health, steps_20k: health, steps_30k: health, steps_40k: health, steps_50k: health,
  squat_100: training, bench_100: training, deadlift_100: training,
}

type Figures = { id: string; unlocked: boolean; goal: number; current: number; progress: number }

/**
 * The achievements as a friend is sent them. On a health one the figures say no more than the badge: the goal and a
 * full bar when unlocked, nothing when not. An id with no side is treated as health.
 */
export function achievementsForFriend<T extends Figures>(achievements: readonly T[]): T[] {
  return achievements.map(row =>
    ACHIEVEMENT_SIDE[row.id] === 'training'
      ? row
      : { ...row, current: row.unlocked ? row.goal : 0, progress: row.unlocked ? 1 : 0 },
  )
}
