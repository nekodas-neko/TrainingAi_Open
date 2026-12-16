// "Who sees what" (#4840): the profile sends every achievement with the figure behind it (`current`). Each achievement
// category must have a plain label in `ACHIEVEMENT_CATEGORY_FIGURES`, so adding an achievement of a new kind fails here
// until the page names what a friend would read through it.
import { describe, expect, it } from 'vitest'
import { buildAchievementDefs, type AchievementFigures } from '@/lib/achievements'
import {
  ACHIEVEMENT_CATEGORY_FIGURES,
  ACHIEVEMENT_PROGRESS_FIGURES,
  FRIEND_FIGURES,
} from '@trainingai/shared/sharing/what-others-see'

const figures: AchievementFigures = {
  totalSessions: 1, totalVolumeKg: 1, totalSets: 1, bestStreak: 1, prCount: 1, earlyBirdCount: 1, nightOwlCount: 1,
  monthsActive: 1, foodDays: 1, foodBestStreak: 1, calorieGoalBestStreak: 1, sleepDays: 1, sleepBestStreak: 1,
  weightLogCount: 1, maxDailySteps: 1, prFor: () => 1,
}
const defs = buildAchievementDefs(figures)

describe('every achievement a friend can read has a named figure group (#4840)', () => {
  it('maps every achievement’s category to at least one label the friends line says', () => {
    expect(defs.length).toBeGreaterThan(40)
    const unmapped = defs.filter(d => !(ACHIEVEMENT_CATEGORY_FIGURES[d.category]?.length > 0)).map(d => `${d.id} (${d.category})`)
    expect(unmapped).toEqual([])
    for (const labels of Object.values(ACHIEVEMENT_CATEGORY_FIGURES)) {
      for (const label of labels) expect(FRIEND_FIGURES, label).toContain(label)
    }
  })

  it('names the figures added in review: sets, workout times, months trained, days with food logged, records', () => {
    const named = (ids: string[]) => ids.map(id => defs.find(d => d.id === id)!.category)
    for (const category of named(['sets_100', 'early_bird', 'night_owl', 'months_3', 'food_first', 'first_pr', 'prs_5'])) {
      expect(ACHIEVEMENT_CATEGORY_FIGURES[category].length).toBeGreaterThan(0)
    }
    expect(ACHIEVEMENT_PROGRESS_FIGURES).toEqual(expect.arrayContaining([
      'how many sets you have logged',
      'how many workouts you did before 7am or after 9pm',
      'how many calendar months you have trained',
      'how many days you have logged food',
      'how many personal records you have set',
    ]))
  })

  it('has no category in the map that no achievement uses, so the map cannot drift the other way', () => {
    expect(Object.keys(ACHIEVEMENT_CATEGORY_FIGURES).sort()).toEqual([...new Set(defs.map(d => d.category))].sort())
  })
})
