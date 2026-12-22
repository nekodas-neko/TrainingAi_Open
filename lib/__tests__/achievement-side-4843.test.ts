// #4843: a friend is sent no figure behind a health achievement. Made-up figures.
import { describe, expect, it } from 'vitest'
import { buildAchievementDefs, type AchievementFigures } from '@/lib/achievements'
import { ACHIEVEMENT_SIDE, achievementsForFriend } from '@trainingai/shared/sharing/achievement-side'
import { ACHIEVEMENT_WITHHELD_FIELDS } from '@trainingai/shared/sharing/what-others-see'

const probes = {
  totalSessions: 1001, totalVolumeKg: 1002, totalSets: 1003, bestStreak: 1004, prCount: 1005, earlyBirdCount: 1006,
  nightOwlCount: 1007, monthsActive: 1008, foodDays: 1009, foodBestStreak: 1010, calorieGoalBestStreak: 1011,
  sleepDays: 1012, sleepBestStreak: 1013, weightLogCount: 1014, maxDailySteps: 1015,
}
const defs = buildAchievementDefs({ ...probes, prFor: () => 2001 } satisfies AchievementFigures)
const fieldRead = (current: number) => Object.entries(probes).find(([, v]) => v === current)?.[0] ?? 'prFor'

describe('the side of each achievement (#4843)', () => {
  it('every achievement has one, and no side is left for an achievement that is gone', () => {
    expect(Object.keys(ACHIEVEMENT_SIDE).sort()).toEqual(defs.map(d => d.id).sort())
  })

  it('is health exactly where the figure read is one a friend is not sent', () => {
    for (const d of defs) {
      expect(ACHIEVEMENT_SIDE[d.id], d.id).toBe(ACHIEVEMENT_WITHHELD_FIELDS.includes(fieldRead(d.current)) ? 'health' : 'training')
    }
  })

  it('sends a health figure only as the badge says it, and a training figure as it is', () => {
    const row = (id: string, unlocked: boolean) => ({ id, unlocked, goal: 30, current: unlocked ? 41 : 17, progress: unlocked ? 1 : 17 / 30 })
    expect(achievementsForFriend([row('food_streak_30', true), row('weight_30', false), row('sets_100', false), row('made_up_new_one', false)])).toEqual([
      { id: 'food_streak_30', unlocked: true, goal: 30, current: 30, progress: 1 },
      { id: 'weight_30', unlocked: false, goal: 30, current: 0, progress: 0 },
      row('sets_100', false),
      { id: 'made_up_new_one', unlocked: false, goal: 30, current: 0, progress: 0 },
    ])
  })
})
