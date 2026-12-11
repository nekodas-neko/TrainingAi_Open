// #4412 item 1, the fourth review round. Round 3's rule for titles and series names refused honest charts
// a model writes all the time when a turn reads several tools: a calorie chart whose series is "kcal", a
// bench chart titled "Push day", a title with the word "Sessions" in it. Each "passes" test here failed on
// the commit before this round (15bb576af); each has, below it, the dishonest chart that must stay refused.
// The model is never called: pure functions of a chart and made-up results.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const result = (toolName: string, value: unknown) => ({
  type: 'tool-result' as const, toolCallId: `c-${toolName}`, toolName,
  output: { type: 'json', value } as ToolResultPart['output'],
})
const turn = (...results: ReturnType<typeof result>[]): ModelMessage[] => [
  { role: 'user', content: 'q' },
  { role: 'tool', content: results },
]
const chart = (chartType: 'line' | 'bar' | 'pie', labels: string[], series: Array<[string, number[]]>, title?: string) => ({
  kind: 'chart' as const, chartType, labels, ...(title ? { title } : {}),
  datasets: series.map(([label, data]) => ({ label, data })),
})
const verdict = (v: ReturnType<typeof checkChart>) => (v.ok ? `PASS ${v.output.source}` : `REFUSED ${v.message}`)
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(from, i))

const energy = result('getEnergyBalance', {
  date: '2026-12-08', eatenKcal: 1900, burnedKcal: 2500, netKcal: -600, dailyBudgetKcal: 2300,
  maintenance: { kcal: 2400 },
})
const nutrition = result('getNutritionDay', {
  date: '2026-12-08', eatenKcal: 1900, remainingKcal: 400,
  totals: { calories: 1900, proteinG: 150, carbsG: 210, fatG: 60 },
  targets: { calories: 2300, proteinG: 180, carbsG: 250, fatG: 75 },
  items: [{ name: 'Oats', calories: 450, proteinG: 15 }, { name: 'Chicken and rice', calories: 700, proteinG: 55 }],
})
const benchDates = days('2026-11-10', 5).map((_, i) => shiftDateStr('2026-11-10', i * 7))
const benchRows = benchDates.map((date, i) => ({
  date, exercise: 'Barbell Bench Press', session: 'Push', estimated1rm: 100 + i * 1.25, volumeKg: 3000 + i * 150,
}))
const pressRows = benchDates.map((date, i) => ({
  date: shiftDateStr(date, 2), exercise: 'Overhead Press', session: 'Push', estimated1rm: 60 + i * 1.25, volumeKg: 1800 + i * 100,
}))
const bench = result('getWorkoutsByExercise', { matches: benchRows })
const benchAndPress = result('getWorkoutsByExercise', {
  matches: [...benchRows, ...pressRows].sort((a, b) => a.date.localeCompare(b.date)),
})
const program = result('getProgramStructure', {
  sessions: [
    { name: 'Push', position: 1, exercises: [{ name: 'Barbell Bench Press', position: 1 }, { name: 'Overhead Press', position: 2 }] },
    { name: 'Pull', position: 2, exercises: [{ name: 'Barbell Row', position: 1 }] },
  ],
})
const progress = result('getProgressVsPast', {
  period: 'month', current: { sessionCount: 11, totalVolumeKg: 41000 }, past: { sessionCount: 9, totalVolumeKg: 35000 },
})
const injuries = result('getGoalsAndInjuries', { activeInjuries: [{ muscleName: 'Shoulder', severity: 'mild' }], goals: {} })
const recoveryDates = days('2026-12-01', 7)
const recovery = result('getRecoveryData', {
  daily: recoveryDates.map((date, i) => ({ date, readiness: 70 + i, sleepScore: 80 - i })),
  illnessRadar: recoveryDates.map((date, i) => ({ date, score: 10 + i * 2, level: 1 })),
})
const weekdays = result('getDayOfWeekTrends', {
  avgVolumeByWeekday: { Mon: 4200, Tue: 0, Wed: 3900, Thu: 0, Fri: 4500, Sat: 0, Sun: 0 },
})
const volumes = benchRows.map(r => r.volumeKg)
const e1rms = benchRows.map(r => r.estimated1rm)

describe('a unit is not another field\'s name', () => {
  it.each(['kcal', 'Calories', 'calories'])('passes eaten and burned under a series named "%s"', name => {
    const v = checkChart(chart('bar', ['Eaten', 'Burned'], [[name, [1900, 2500]]]), turn(energy))
    expect(verdict(v)).toMatch(/^PASS From your energy balance/)
  })

  it('passes net calories under a series named "kcal"', () => {
    expect(verdict(checkChart(chart('bar', ['Eaten', 'Net'], [['kcal', [1900, -600]]], 'Calories today'), turn(energy)))).toMatch(/^PASS/)
  })

  it('passes eaten and remaining under "Calories", titled "Calories today", though the day\'s items have a calories field', () => {
    const v = checkChart(chart('bar', ['Eaten', 'Remaining'], [['Calories', [1900, 400]]], 'Calories today'), turn(nutrition))
    expect(verdict(v)).toMatch(/^PASS/)
  })

  it('still refuses a series named for a different field of the same result', () => {
    // The eaten and burned figures under the name of the budget.
    const v = checkChart(chart('bar', ['Eaten', 'Burned'], [['Daily budget', [1900, 2500]]]), turn(energy))
    expect(v.ok).toBe(false)
  })

  it('still refuses a unit that is not the charted figures\' own', () => {
    expect(checkChart(chart('bar', ['Eaten', 'Burned'], [['Protein (g)', [1900, 2500]]]), turn(energy, nutrition)).ok).toBe(false)
  })
})

describe('a name from another tool does not contradict the chart', () => {
  it.each(['Volume per session, push day', 'Push session volume', 'Push day'])(
    'passes bench rows titled "%s" when the program (with a session called Push) was read too', title => {
      const v = checkChart(chart('line', benchDates, [['Volume', volumes]], title), turn(bench, program))
      expect(verdict(v)).toMatch(/^PASS From your logged sets: Barbell Bench Press volume/)
    })

  it('passes "Push day bench 1RM"', () => {
    expect(verdict(checkChart(chart('line', benchDates, [['Estimated 1RM', e1rms]], 'Push day bench 1RM'), turn(bench, program)))).toMatch(/^PASS/)
  })

  it('passes a bench chart titled with the injury it is about', () => {
    const v = checkChart(chart('line', benchDates, [['Estimated 1RM', e1rms]], 'Bench press since your shoulder injury'), turn(bench, injuries))
    expect(verdict(v)).toMatch(/^PASS/)
  })

  it('still refuses bench rows titled for the other lift of the same read, with the program read too', () => {
    const v = checkChart(chart('line', benchDates, [['Estimated 1RM', e1rms]], 'Overhead press estimated 1RM'), turn(benchAndPress, program))
    expect(v.ok).toBe(false)
    expect(verdict(v)).toMatch(/overhead press/i)
  })

  it('a word both lifts share does not name the charted one, a word only it has does', () => {
    const titled = (title: string) => checkChart(chart('line', benchDates, [['Estimated 1RM', e1rms]], title), turn(benchAndPress))
    expect(titled('Overhead press').ok).toBe(false)
    expect(titled('Bench 1RM').ok).toBe(true)
    expect(titled('Bench press, not overhead press').ok).toBe(true)
  })
})

describe('a lift is a lift, whichever tool returned it', () => {
  const records = result('getPersonalRecords', {
    records: { 'Overhead Press': { estimated1rm: 65, unit: 'kg' }, 'Back Squat': { estimated1rm: 140, unit: 'kg' }, 'Deadlift': { estimated1rm: 180, unit: 'kg' } },
  })
  const plateau = result('getPlateauReport', { exercises: [{ exerciseName: 'Overhead Press', sessionsAnalyzed: 8, daysSinceLastPr: 40 }] })
  const benchTitled = (title: string, ...also: ReturnType<typeof result>[]) =>
    checkChart(chart('line', benchDates, [['Estimated 1RM', e1rms]], title), turn(bench, ...also))

  it.each([['the records', records], ['the plateau report', plateau], ['the program', program]] as const)(
    'refuses bench rows titled "Overhead press 1RM" when overhead press was read only in %s', (_from, other) => {
      const v = benchTitled('Overhead press 1RM', other)
      expect(v.ok).toBe(false)
      expect(verdict(v)).toMatch(/overhead press/i)
    })

  it('refuses bench rows titled or named for a lift from the records', () => {
    expect(benchTitled('Back squat 1RM', records).ok).toBe(false)
    expect(checkChart(chart('line', benchDates, [['Deadlift', e1rms]]), turn(bench, records)).ok).toBe(false)
  })

  it('still passes the bench titles, with the records and the program read', () => {
    expect(verdict(benchTitled('Bench press estimated 1RM', records, program))).toMatch(/^PASS/)
    expect(verdict(benchTitled('Push day bench 1RM', records, program))).toMatch(/^PASS/)
    expect(verdict(benchTitled('Strength over five weeks', records, program))).toMatch(/^PASS/)
  })

  it('refuses the records of two lifts titled for a third that was read in the logged sets', () => {
    const v = checkChart(chart('bar', ['Back Squat', 'Deadlift'], [['Estimated 1RM', [140, 180]]], 'Bench press 1RM'), turn(records, bench))
    expect(v.ok).toBe(false)
  })
})

describe('a word any name may hold does not name the charted food', () => {
  const day = result('getNutritionDay', {
    date: '2026-12-08', eatenKcal: 1500,
    items: [
      { name: 'Rice with chicken', calories: 700, proteinG: 55 }, { name: 'Oats', calories: 450, proteinG: 15 },
      { name: 'Greek yoghurt', calories: 350, proteinG: 30 },
    ],
  })
  const two = (title: string) => checkChart(chart('bar', ['Rice with chicken', 'Oats'], [['Calories', [700, 450]]], title), turn(day))

  it('refuses a title that names a third food and shares only "with" with a charted one', () => {
    expect(two('Greek yoghurt with berries').ok).toBe(false)
  })

  it('passes a title that names a charted food, or none', () => {
    expect(verdict(two('Rice with chicken and oats'))).toMatch(/^PASS/)
    expect(verdict(two('Calories by food'))).toMatch(/^PASS/)
  })
})

describe('a title is prose, not a list of field names', () => {
  it('passes bench volume titled "Training sessions" when a result with a sessions figure was read', () => {
    expect(verdict(checkChart(chart('line', benchDates, [['Volume', volumes]], 'Training sessions'), turn(bench, progress)))).toMatch(/^PASS/)
  })

  it('passes "Average volume by weekday" over the weekday figures when another result has a volume figure', () => {
    const v = checkChart(chart('bar', ['Mon', 'Wed', 'Fri'], [['Volume', [4200, 3900, 4500]]], 'Average volume by weekday'), turn(weekdays, progress))
    expect(verdict(v)).toMatch(/^PASS/)
  })

  it('passes readiness under a series named "Score" when another array of the result has a score field', () => {
    const v = checkChart(chart('line', recoveryDates, [['Score', recoveryDates.map((_, i) => 70 + i)]], 'Readiness this week'), turn(recovery))
    expect(verdict(v)).toMatch(/^PASS From your recovery data: readiness/)
  })

  it('still refuses a series named for another field, wherever it was read', () => {
    const v = checkChart(chart('line', recoveryDates, [['Sleep score', recoveryDates.map((_, i) => 70 + i)]]), turn(recovery))
    expect(v.ok).toBe(false)
  })
})

describe('the title is held to what the whole chart draws from', () => {
  it('passes "Protein vs target" over figures labelled Eaten and Target', () => {
    const v = checkChart(chart('bar', ['Eaten', 'Target'], [['Protein', [150, 180]]], 'Protein vs target'), turn(nutrition))
    expect(verdict(v)).toMatch(/^PASS From your food log: protein \(eaten and target\)/)
  })

  it('still refuses the targets titled as eaten when nothing else says which they are', () => {
    const v = checkChart(chart('bar', ['Protein', 'Carbs', 'Fat'], [['Grams', [180, 250, 75]]], 'Protein eaten today'), turn(nutrition))
    expect(v.ok).toBe(false)
  })

  it('still refuses last month\'s figures titled "This month", whatever the series says', () => {
    const v = checkChart(chart('bar', ['Sessions', 'Total volume'], [['Last month', [9, 35000]]], 'This month'), turn(progress))
    expect(v.ok).toBe(false)
  })

  it('still refuses eaten and target swapped under that title', () => {
    expect(checkChart(chart('bar', ['Eaten', 'Target'], [['Protein', [180, 150]]], 'Protein vs target'), turn(nutrition)).ok).toBe(false)
  })
})

describe('a plan with one kind of day', () => {
  const plan = result('getMealPlan', { available: true, name: 'Plan', mealsPerDay: 2, variants: [
    { dayType: 'training', calories: 2600, proteinG: 180, carbsG: 300, fatG: 70, meals: [
      { name: 'Breakfast', calories: 1200, proteinG: 80 }, { name: 'Dinner', calories: 1400, proteinG: 100 }] },
  ] })

  it('passes its macros titled "Training day macros"', () => {
    const v = checkChart(chart('pie', ['Protein', 'Carbs', 'Fat'], [['Grams', [180, 300, 70]]], 'Training day macros'), turn(plan))
    expect(verdict(v)).toMatch(/^PASS From your meal plan/)
  })

  it('passes its meals titled "Training day meals"', () => {
    const v = checkChart(chart('bar', ['Breakfast', 'Dinner'], [['Calories', [1200, 1400]]], 'Training day meals'), turn(plan))
    expect(verdict(v)).toMatch(/^PASS From your meal plan/)
  })
})
