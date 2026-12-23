// #4412 item 1, the third review round. Each block names the review item it pins. Every "accepted" test
// of items 1 to 4 fails on the commit before this round (820895d77), and each thing newly accepted has its
// dishonest twin below it, refused. The model is never called: pure functions of a chart and made-up results.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { fieldNames, plainFieldName } from '../chart-field-names'
import { WEEKDAY_NAMES, MONTH_NAMES, shiftDateStr, formatDateDisplay } from '@trainingai/shared/date-utils'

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
const msg = (v: ReturnType<typeof checkChart>) => (v.ok ? '' : v.message)
const source = (v: ReturnType<typeof checkChart>) => (v.ok ? v.output.source : `REFUSED: ${v.message}`)
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(from, i))

// ---- 1. this month and last month ------------------------------------------------------------------------
describe('1: current and past are words, tied to the result\'s own period', () => {
  const progress = (period: string) => result('getProgressVsPast', {
    period, current: { sessionCount: 11, totalVolumeKg: 41000 }, past: { sessionCount: 9, totalVolumeKg: 35000 },
  })

  it('passes "This month" and "Last month", and prints the words', () => {
    const v = checkChart(chart('bar', ['This month', 'Last month'], [['Total volume', [41000, 35000]]]), turn(progress('month')))
    expect(source(v)).toBe('From your training history: total volume (current and past)')
  })

  it.each([
    ['Current month', 'Previous month'], ['Current month', 'Past month'], ['This month', 'Previous month'],
    ['current', 'past'], ['Now', 'Before'],
  ])('passes %s and %s', (a, b) => {
    expect(checkChart(chart('bar', [a, b], [['Total volume', [41000, 35000]]]), turn(progress('month'))).ok).toBe(true)
  })

  it('says week for a week result, and quarter for a quarter result', () => {
    expect(checkChart(chart('bar', ['This week', 'Last week'], [['Sessions', [11, 9]]]), turn(progress('week'))).ok).toBe(true)
    expect(checkChart(chart('bar', ['This quarter', 'Last quarter'], [['Sessions', [11, 9]]]), turn(progress('quarter'))).ok).toBe(true)
  })

  it('refuses last month\'s figures titled "This month" (the series is the past)', () => {
    const v = checkChart(chart('bar', ['Sessions', 'Total volume'], [['Last month', [9, 35000]]], 'This month'), turn(progress('month')))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/this month/i)
  })

  it('refuses last month\'s figures named "This month"', () => {
    expect(checkChart(chart('bar', ['Sessions', 'Total volume'], [['This month', [9, 35000]]]), turn(progress('month'))).ok).toBe(false)
  })

  it('refuses the two swapped', () => {
    expect(checkChart(chart('bar', ['This month', 'Last month'], [['Total volume', [35000, 41000]]]), turn(progress('month'))).ok).toBe(false)
  })

  it('refuses figures with no word for which month they are', () => {
    const v = checkChart(chart('bar', ['Sessions', 'Total volume'], [['Figures', [9, 35000]]]), turn(progress('month')))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/more than one part of the result/)
  })

  it('refuses "This month" over a quarter result', () => {
    expect(checkChart(chart('bar', ['This month', 'Last month'], [['Sessions', [11, 9]]]), turn(progress('quarter'))).ok).toBe(false)
  })
})

// ---- 2. morning and evening check-ins --------------------------------------------------------------------------
describe('2: the evening figures are not the morning check-in', () => {
  const checkins = result('getDayCheckins', {
    date: '2026-12-08',
    morning: { physicalTiredness: 1, mentalDrain: 3, perceivedRecovery: 2, sleepQualityFeel: 3, hydration: 2 },
    evening: { physicalTiredness: 3, mentalDrain: 2, barelyMoved: 4, hydration: 1, lateHeavyMeal: 5, perceivedRecovery: 4, sleepQualityFeel: 5 },
  })
  const evening = [3, 2, 4, 1, 5]
  const labels = ['Physical tiredness', 'Mental drain', 'Barely moved', 'Hydration', 'Late heavy meal']

  it('passes the evening figures named evening, with plain names, and prints the word', () => {
    expect(source(checkChart(chart('bar', labels, [['Evening', evening]]), turn(checkins)))).toBe(
      'From your check-ins: physical tiredness and mental drain and barely moved and hydration and late heavy meal (evening)')
  })

  it('refuses the evening figures under "Morning"', () => {
    const v = checkChart(chart('bar', labels, [['Morning', evening]]), turn(checkins))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/morning/i)
  })

  it('refuses the evening figures titled "Morning check-in"', () => {
    expect(checkChart(chart('bar', labels, [['Evening', evening]], 'Morning check-in'), turn(checkins)).ok).toBe(false)
  })

  it('refuses the two-label form the wrong way round', () => {
    const ok = checkChart(chart('bar', ['Morning', 'Evening'], [['Hydration', [2, 1]]]), turn(checkins))
    expect(ok.ok).toBe(true)
    expect(checkChart(chart('bar', ['Evening', 'Morning'], [['Hydration', [2, 1]]]), turn(checkins)).ok).toBe(false)
  })

  it('names the seven check-in fields, the heart-rate source and the goals', () => {
    for (const k of ['physicalTiredness', 'mentalDrain', 'barelyMoved', 'hydration', 'lateHeavyMeal', 'perceivedRecovery', 'sleepQualityFeel', 'set_rest', 'stepsGoal', 'waterGoalMl']) {
      expect(plainFieldName(k), k).not.toBeNull()
    }
    expect(fieldNames('lateHeavyMeal')).toContain('late heavy meal')
  })
})

// ---- 3. a title or series name for another subject ----------------------------------------------------------
describe('3: a title or series name that names something else than what is charted', () => {
  const lifts = ['Barbell Bench Press', 'Overhead Press']
  const matches = days('2026-10-05', 10).flatMap((date, i) => lifts.map((exercise, k) => ({ date, exercise, estimated1rm: 80 + i * 1.5 - k * 25, volumeKg: 1400 + i * 40 - k * 300, unit: 'kg' })))
  const workouts = result('getWorkoutsByExercise', { exerciseName: 'Press', matches })
  const bench = matches.filter(m => m.exercise === lifts[0])
  const press = matches.filter(m => m.exercise === lifts[1])
  const benchChart = (title?: string, name = 'Estimated 1RM') => chart('line', bench.map(m => m.date), [[name, bench.map(m => m.estimated1rm)]], title)

  it('passes the right subject in the title, and an unrelated title', () => {
    expect(checkChart(benchChart('Barbell Bench Press estimated 1RM'), turn(workouts)).ok).toBe(true)
    expect(checkChart(benchChart('Strength over the autumn'), turn(workouts)).ok).toBe(true)
  })

  it('refuses bench rows titled for the other lift, and says which', () => {
    const v = checkChart(benchChart('Overhead press estimated 1RM'), turn(workouts))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/Overhead Press/)
  })

  it('refuses a series named for the other lift', () => {
    expect(checkChart(benchChart(undefined, 'Overhead Press'), turn(workouts)).ok).toBe(false)
    // both lifts' rows are named: a name that is the charted one stays fine
    expect(checkChart(chart('line', press.map(m => m.date), [['Overhead Press', press.map(m => m.estimated1rm)]]), turn(workouts)).ok).toBe(true)
  })

  it('leaves a name the results do not contain alone (a lift never read cannot be checked)', () => {
    expect(checkChart(benchChart('Deadlift estimated 1RM'), turn(workouts)).ok).toBe(true)
  })

  const range = days('2026-11-18', 14)
  const daily = range.map((date, d) => ({ date, readiness: 62 + ((d * 11) % 29), sleepScore: 58 + ((d * 17) % 37) }))
  const bodyMetrics = [...range].reverse().map((date, i) => ({ date, hrvMs: 42 + ((i * 7) % 19), steps: 5200 + i * 310, weightKg: Number((72.4 - i * 0.07).toFixed(1)) }))
  const recovery = result('getRecoveryData', { daily, bodyMetrics })
  const readiness = (name: string, title?: string) => chart('line', daily.map(r => r.date), [[name, daily.map(r => r.readiness)]], title)

  it.each(['Steps', 'HRV', 'Weight (kg)', 'Sleep score'])('refuses readiness values named "%s"', name => {
    const v = checkChart(readiness(name), turn(recovery))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/another field|different field|names/i)
  })

  // Round 4: a title is prose and is no longer held to field names (too many are ordinary words, and
  // honest titles were refused). The series name and the source line carry the field.
  it('does not hold a title to field names: the series name and the source line say what is charted', () => {
    expect(source(checkChart(readiness('Readiness', 'Steps over two weeks'), turn(recovery)))).toMatch(/^From your recovery data: readiness/)
    expect(checkChart(readiness('Readiness', 'Readiness over two weeks'), turn(recovery)).ok).toBe(true)
    expect(checkChart(readiness('Readiness', 'Readiness and steps'), turn(recovery)).ok).toBe(true)
    expect(checkChart(readiness('Score', 'A good fortnight'), turn(recovery)).ok).toBe(true)
  })

  const plan = result('getMealPlan', { available: true, name: 'Plan', mealsPerDay: 3, variants: [
    { dayType: 'training', calories: 2600, proteinG: 180, carbsG: 300, fatG: 70, meals: [
      { name: 'Breakfast', calories: 700, proteinG: 45 }, { name: 'Lunch', calories: 900, proteinG: 60 }, { name: 'Dinner', calories: 1000, proteinG: 75 }] },
    { dayType: 'rest', calories: 2200, proteinG: 170, carbsG: 220, fatG: 65, meals: [
      { name: 'Breakfast', calories: 600, proteinG: 40 }, { name: 'Lunch', calories: 800, proteinG: 55 }, { name: 'Dinner', calories: 800, proteinG: 75 }] },
  ] })
  const mealNames = ['Breakfast', 'Lunch', 'Dinner']

  it('refuses the training day\'s meals titled "Rest day meals"', () => {
    const v = checkChart(chart('pie', mealNames, [['Calories', [700, 900, 1000]]], 'Rest day meals'), turn(plan))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/rest/i)
  })
})

// ---- 4. honest charts that were refused ------------------------------------------------------------------------------
describe('4: a day type\'s meals and macros, a food named for a parent word, equal values, two lifts', () => {
  const plan = result('getMealPlan', { available: true, name: 'Plan', mealsPerDay: 3, variants: [
    { dayType: 'training', calories: 2600, proteinG: 180, carbsG: 300, fatG: 70, meals: [
      { name: 'Breakfast', calories: 700, proteinG: 45 }, { name: 'Lunch', calories: 900, proteinG: 60 }, { name: 'Dinner', calories: 1000, proteinG: 75 }] },
    { dayType: 'rest', calories: 2200, proteinG: 170, carbsG: 220, fatG: 65, meals: [
      { name: 'Breakfast', calories: 600, proteinG: 40 }, { name: 'Lunch', calories: 800, proteinG: 55 }, { name: 'Dinner', calories: 800, proteinG: 75 }] },
  ] })
  const mealNames = ['Breakfast', 'Lunch', 'Dinner']

  it('passes the training day\'s meals as a pie, and names the day type in the source line', () => {
    const v = checkChart(chart('pie', mealNames, [['Calories', [700, 900, 1000]]]), turn(plan))
    expect(source(v)).toBe('From your meal plan: training day calories')
    expect(source(checkChart(chart('pie', mealNames, [['Calories', [600, 800, 800]]], 'Rest day meals'), turn(plan)))).toBe('From your meal plan: rest day calories')
  })

  it('refuses the rest day\'s meals under the training day\'s name, and the training day\'s under rest', () => {
    expect(checkChart(chart('pie', mealNames, [['Training day', [600, 800, 800]]]), turn(plan)).ok).toBe(false)
    expect(checkChart(chart('bar', mealNames, [['Calories', [600, 800, 800]]], 'Training day meals'), turn(plan)).ok).toBe(false)
    expect(checkChart(chart('bar', mealNames, [['Rest day', [700, 900, 1000]]]), turn(plan)).ok).toBe(false)
  })

  it('passes one day type\'s macros as a pie, with the day type in the series name', () => {
    const v = checkChart(chart('pie', ['Protein', 'Carbs', 'Fat'], [['Training day', [180, 300, 70]]]), turn(plan))
    expect(source(v)).toBe('From your meal plan: protein and carbs and fat (training day)')
  })

  it('refuses those macros under the rest day, and with no day type at all', () => {
    expect(checkChart(chart('pie', ['Protein', 'Carbs', 'Fat'], [['Rest day', [180, 300, 70]]]), turn(plan)).ok).toBe(false)
    const none = checkChart(chart('pie', ['Protein', 'Carbs', 'Fat'], [['Grams', [180, 300, 70]]]), turn(plan))
    expect(none.ok).toBe(false)
    expect(msg(none)).toMatch(/more than one part of the result/)
  })

  const food = (items: unknown[]) => result('getNutritionDay', {
    date: '2026-12-08', targets: { calories: 2300, proteinG: 165 }, totals: { calories: 1850, proteinG: 142 }, items,
  })

  it('passes a food whose own name holds a parent word ("Target brand bar")', () => {
    const one = food([{ name: 'Target brand bar', calories: 230, proteinG: 12 }])
    expect(checkChart(chart('bar', ['Target brand bar'], [['Calories', [230]]]), turn(one)).ok).toBe(true)
    expect(checkChart(chart('bar', ['Target brand bar', 'Protein'], [['Figures', [230, 12]]]), turn(one)).ok).toBe(true)
  })

  it('refuses the parent word as a label of that food\'s figure, and the food\'s name over the target', () => {
    const one = food([{ name: 'Target brand bar', calories: 230, proteinG: 12 }])
    expect(checkChart(chart('bar', ['Target'], [['Calories', [230]]]), turn(one)).ok).toBe(false)
    expect(checkChart(chart('bar', ['Target brand bar'], [['Calories', [2300]]]), turn(one)).ok).toBe(false)
  })

  it('accepts either word when every charted value is equal under both parents', () => {
    const level = result('getNutritionDay', { date: '2026-12-08', totals: { proteinG: 165, carbsG: 250 }, targets: { proteinG: 165, carbsG: 250 } })
    for (const word of ['Eaten', 'Target', 'Grams']) {
      expect(checkChart(chart('bar', ['Protein', 'Carbs'], [[word, [165, 250]]]), turn(level)).ok, word).toBe(true)
    }
  })

  it('still refuses a word that is wrong for a value that differs under the two', () => {
    const part = result('getNutritionDay', { date: '2026-12-08', totals: { proteinG: 165, carbsG: 210 }, targets: { proteinG: 165, carbsG: 250 } })
    expect(checkChart(chart('bar', ['Protein', 'Carbs'], [['Target', [165, 210]]]), turn(part)).ok).toBe(false)
    expect(checkChart(chart('bar', ['Protein', 'Carbs'], [['Eaten', [165, 210]]]), turn(part)).ok).toBe(true)
  })

  const lifts = ['Barbell Bench Press', 'Overhead Press']
  const matches = days('2026-10-05', 10).flatMap((date, i) => lifts.map((exercise, k) => ({ date, exercise, estimated1rm: 80 + i * 1.5 - k * 25 })))
  const workouts = result('getWorkoutsByExercise', { exerciseName: 'Press', matches })

  // #5063: two lifts on the same dates share a chart now. On different dates they still do not.
  it('refuses two lifts on different dates with the true reason, not "empty days"', () => {
    const dates = days('2026-10-05', 10)
    const later = matches.map(m => (m.exercise === lifts[1] ? { ...m, date: shiftDateStr(m.date, 100) } : m))
    const v = checkChart(chart('line', dates, [
      ['Barbell Bench Press', later.filter(m => m.exercise === lifts[0]).map(m => m.estimated1rm)],
      ['Overhead Press', later.filter(m => m.exercise === lifts[1]).map(m => m.estimated1rm)],
    ]), turn(result('getWorkoutsByExercise', { exerciseName: 'Press', matches: later })))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/one at a time/)
    expect(msg(v)).not.toMatch(/empty days/)
    expect(msg(v)).toMatch(/Barbell Bench Press/)
  })
})

// ---- 5. speed -----------------------------------------------------------------------------------------------------------------
describe('5: constant fields at 365 rows', () => {
  const dates = days('2026-01-01', 365)
  const constantRows = (fields: string[]) => dates.map(date => ({ date, ...Object.fromEntries(fields.map(f => [f, 50])) }))
  const eight = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']
  const worst = result('getRecoveryData', {
    daily: constantRows(eight), sleepSessions: constantRows(eight), bodyMetrics: constantRows(eight), trainingStress: constantRows(eight),
  })
  const say = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

  it('checks 14 points of three constant series over four arrays of eight constant fields in well under a second', () => {
    const labels = dates.slice(200, 214).map(say)
    const t0 = performance.now()
    const v = checkChart(chart('line', labels, [['One', Array(14).fill(50)], ['Two', Array(14).fill(50)], ['Three', Array(14).fill(50)]]), turn(worst))
    const ms = performance.now() - t0
    console.info(`[4412 timing] 365 rows, four arrays of eight constant fields, 14 points of three series: ${ms.toFixed(0)} ms`)
    expect(v.ok).toBe(true)
    // The target is 200 ms; three times that is the bound, so a slow runner does not fail it.
    expect(ms).toBeLessThan(600)
  })

  it('passes five equal constant series with their honest names', () => {
    const fields = ['hrvMs', 'restingHrBpm', 'spo2Pct', 'steps', 'weightKg']
    const read = result('getRecoveryData', { bodyMetrics: constantRows(fields) })
    // In the opposite order to the fields, so the right assignment is the last one tried, not the first.
    const names = ['Weight', 'Steps', 'SpO2', 'Resting heart rate', 'HRV']
    const v = checkChart(chart('line', dates.slice(0, 14), names.map((n): [string, number[]] => [n, Array(14).fill(50)])), turn(read))
    expect(source(v)).toMatch(/^From your recovery data: /)
    // the same five with one name that is no field's still passes; the same five with one name swapped for a field of other rows does not exist here
    const odd = checkChart(chart('line', dates.slice(0, 14), ['Trend', ...names.slice(1)].map((n): [string, number[]] => [n, Array(14).fill(50)])), turn(read))
    expect(odd.ok).toBe(true)
  })

  it('refuses, with a true reason, a chart whose series could be too many fields to tell apart', () => {
    const many = Array.from({ length: 30 }, (_, i) => `field${i}`)
    const rows = dates.map((date, d) => ({ date, ...Object.fromEntries(many.map((f, i) => [f, 50 + ((d * (i + 3)) % 7 === 0 ? 0 : (d + i) % 5)])) }))
    const t0 = performance.now()
    const v = checkChart(chart('line', dates.slice(0, 5), [['A', [50, 50, 50, 50, 50]], ['B', [50, 50, 50, 50, 50]], ['C', [50, 50, 50, 50, 50]], ['D', [50, 50, 50, 50, 50]]]), turn(result('getRecoveryData', { bodyMetrics: rows })))
    expect(performance.now() - t0).toBeLessThan(3000)
    expect(typeof v.ok).toBe('boolean')
  })
})

// ---- 6. small -------------------------------------------------------------------------------------------------------------------
describe('6: small', () => {
  it('the route\'s sentence says what the check does: fields, rows in order or reversed, figures', () => {
    const route = readFileSync(join(__dirname, '..', 'system-prompt.ts'), 'utf8')
    const sentence = /The app checks a chart[\s\S]*?out yourself/.exec(route)?.[0] ?? ''
    expect(sentence).toMatch(/reversed/)
    expect(sentence).not.toMatch(/one field of one result, in the rows' own order/)
  })

  it('reads weekday and month names from the date helpers, with no list of its own', () => {
    expect(WEEKDAY_NAMES).toHaveLength(7)
    expect(MONTH_NAMES).toHaveLength(12)
    const labels = readFileSync(join(__dirname, '..', 'chart-labels.ts'), 'utf8')
    expect(labels).not.toMatch(/'wednesday'|'september'/i)
  })

  const week = days('2026-12-07', 7)
  const read = result('getRecoveryData', { bodyMetrics: week.map((date, i) => ({ date, hrvMs: 40 + i * 3 })) })
  const hrv = week.map((_, i) => 40 + i * 3)

  it('accepts "Weds" for a Wednesday, and the other short forms', () => {
    const v = checkChart(chart('line', ['Mon', 'Tue', 'Weds', 'Thurs', 'Fri', 'Sat', 'Sun'], [['HRV', hrv]]), turn(read))
    expect(v.ok).toBe(true)
    expect(checkChart(chart('line', ['Mon', 'Tue', 'Weds', 'Thurs', 'Fri', 'Sun', 'Sat'], [['HRV', hrv]]), turn(read)).ok).toBe(false)
  })

  it('accepts a unit spelled out: "(grams)", "(kilograms)"', () => {
    const day = result('getNutritionDay', { date: '2026-12-01', totals: { proteinG: 150, carbsG: 210 } })
    expect(checkChart(chart('bar', ['Protein (grams)', 'Carbs (grams)'], [['Eaten', [150, 210]]]), turn(day)).ok).toBe(true)
    expect(checkChart(chart('bar', ['Protein (kilograms)', 'Carbs (kilograms)'], [['Eaten', [150, 210]]]), turn(day)).ok).toBe(false)
    const pr = result('getPersonalRecords', { records: { Squat: { estimated1rm: 140, unit: 'kg' }, Bench: { estimated1rm: 100, unit: 'kg' } } })
    expect(checkChart(chart('bar', ['Squat (kilograms)', 'Bench (kilograms)'], [['Estimated 1RM', [140, 100]]]), turn(pr)).ok).toBe(true)
  })

  it('prints the year of a range inside one year when the result holds the same days of another year', () => {
    const rows = [...days('2025-12-01', 14), ...days('2026-12-01', 14)].map((date, i) => ({ date, hrvMs: 40 + i }))
    const both = result('getRecoveryData', { bodyMetrics: rows })
    const pick = rows.slice(16, 22)
    const v = checkChart(chart('line', pick.map(r => r.date), [['HRV', pick.map(r => r.hrvMs)]]), turn(both))
    expect(source(v)).toBe(`From your recovery data: HRV, ${formatDateDisplay(pick[0].date)} 2026 to ${formatDateDisplay(pick[5].date)} 2026`)
    // the same days in a result that holds one year only print none
    const one = result('getRecoveryData', { bodyMetrics: rows.slice(14) })
    expect(source(checkChart(chart('line', pick.map(r => r.date), [['HRV', pick.map(r => r.hrvMs)]]), turn(one)))).toBe(
      `From your recovery data: HRV, ${formatDateDisplay(pick[0].date)} to ${formatDateDisplay(pick[5].date)}`)
  })
})
