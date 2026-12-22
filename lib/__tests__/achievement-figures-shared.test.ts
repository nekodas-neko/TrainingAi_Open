// "Who sees what" (#4840, #4848): the profile sends every achievement with the figure behind it (`current`). Each
// `AchievementFigures` field an achievement reads must have a plain label in `ACHIEVEMENT_FIGURE_FIELDS`, so a new
// figure, even in an old category, fails here until the page names what a friend would read through it.
import { describe, expect, it } from 'vitest'
import { buildAchievementDefs, type AchievementFigures } from '@/lib/achievements'
import {
  ACHIEVEMENT_FIGURE_FIELDS,
  ACHIEVEMENT_PROGRESS_FIGURES,
  FRIEND_FIGURES,
} from '@trainingai/shared/sharing/what-others-see'

// Every field gets its own value, so an achievement's `current` says which field it read. `Record<keyof ..., ...>`
// makes a field added to the interface a type error here until it is given a probe.
type Probes = Record<Exclude<keyof AchievementFigures, 'prFor'>, number>
const probes: Probes = {
  totalSessions: 1001, totalVolumeKg: 1002, totalSets: 1003, bestStreak: 1004, prCount: 1005, earlyBirdCount: 1006,
  nightOwlCount: 1007, monthsActive: 1008, foodDays: 1009, foodBestStreak: 1010, calorieGoalBestStreak: 1011,
  sleepDays: 1012, sleepBestStreak: 1013, weightLogCount: 1014, maxDailySteps: 1015,
}
const PR_FOR = 2001
const figures: AchievementFigures = { ...probes, prFor: () => PR_FOR }
const defs = buildAchievementDefs(figures)

/** The field a definition's `current` came from, or null when it is none of the probes (a computed figure). */
const fieldRead = (current: number): string | null => {
  if (current === PR_FOR) return 'prFor'
  return Object.entries(probes).find(([, value]) => value === current)?.[0] ?? null
}

describe('every figure an achievement reads is named on the page (#4848)', () => {
  it('each achievement reads exactly one known AchievementFigures field', () => {
    expect(defs.length).toBeGreaterThan(40)
    const unread = defs.filter(d => fieldRead(d.current) === null).map(d => `${d.id} (current ${d.current})`)
    expect(unread).toEqual([])
  })

  it('every field an achievement reads has at least one label the friends line says', () => {
    const missing = [...new Set(defs.map(d => fieldRead(d.current)!))].filter(field => !(ACHIEVEMENT_FIGURE_FIELDS[field]?.length > 0))
    expect(missing).toEqual([])
    for (const labels of Object.values(ACHIEVEMENT_FIGURE_FIELDS)) {
      for (const label of labels) expect(FRIEND_FIGURES, label).toContain(label)
    }
  })

  it('a field the page names but no achievement reads is a stale entry, so the map cannot drift the other way', () => {
    expect(Object.keys(ACHIEVEMENT_FIGURE_FIELDS).sort()).toEqual([...new Set(defs.map(d => fieldRead(d.current)))].sort())
    expect(Object.keys(ACHIEVEMENT_FIGURE_FIELDS).sort()).toEqual([...Object.keys(probes), 'prFor'].sort())
  })

  it('names the figures added in review: sets, workout times, months trained, days with food logged, records', () => {
    const fieldOf = (id: string) => fieldRead(defs.find(d => d.id === id)!.current)!
    for (const field of ['sets_100', 'early_bird', 'night_owl', 'months_3', 'food_first', 'first_pr', 'prs_5'].map(fieldOf)) {
      expect(ACHIEVEMENT_FIGURE_FIELDS[field].length).toBeGreaterThan(0)
    }
    expect(ACHIEVEMENT_PROGRESS_FIGURES).toEqual(expect.arrayContaining([
      'how many sets you have logged',
      'how many workouts you did before 7am or after 9pm',
      'how many calendar months you have trained',
      'how many days you have logged food',
      'how many personal records you have set',
    ]))
  })
})
