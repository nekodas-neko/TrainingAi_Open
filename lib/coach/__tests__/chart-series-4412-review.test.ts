// #4412 item 1, the review round. Each block names the review item it pins; every test of A, B and D
// fails on the commit before this round (2334d7905). The model is never called: pure functions of a
// chart and made-up tool results.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { readLabel, labelNamesDay, dateParts } from '../chart-labels'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const result = (toolName: string, value: unknown) => ({
  type: 'tool-result' as const, toolCallId: `c-${toolName}`, toolName,
  output: { type: 'json', value } as ToolResultPart['output'],
})
const turn = (...results: ReturnType<typeof result>[]): ModelMessage[] => [
  { role: 'user', content: 'q' },
  { role: 'tool', content: results },
]
const chart = (labels: string[], series: Array<[string, number[]]>, chartType: 'line' | 'bar' | 'pie' = 'line', title?: string) => ({
  kind: 'chart' as const, chartType, labels, ...(title ? { title } : {}),
  datasets: series.map(([label, data]) => ({ label, data })),
})
const msg = (v: ReturnType<typeof checkChart>) => (v.ok ? '' : v.message)
const iso = (month: number, day: number, year = 2026) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

// ---- A1: rows of two subjects in one run -------------------------------------------------------------
describe('A1: a date-labelled series is the rows of one name', () => {
  // `getWorkoutsByExercise({exerciseName: "Press"})` matches by substring: two lifts on the same dates, alternating.
  const rows = Array.from({ length: 8 }, (_, i) => i).flatMap(i => [
    { date: iso(10, 16 + i), exercise: 'Barbell Bench Press', estimated1rm: 80 + i, unit: 'kg' },
    { date: iso(10, 16 + i), exercise: 'Overhead Press', estimated1rm: 50 + i * 2, unit: 'kg' },
  ])
  const read = result('getWorkoutsByExercise', { exerciseName: 'Press', matches: rows })
  const bench = rows.filter(r => r.exercise === 'Barbell Bench Press')

  it('passes the bench rows alone, and names the lift in the source line', () => {
    const v = checkChart(chart(bench.map(r => r.date), [['Estimated 1RM', bench.map(r => r.estimated1rm)]]), turn(read))
    expect(v.ok && v.output.source).toBe('From your logged sets: Barbell Bench Press estimated 1RM, 16 Oct to 23 Oct')
  })

  it('refuses all rows of both lifts under one name', () => {
    const v = checkChart(chart(rows.map(r => r.date), [['Estimated 1RM', rows.map(r => r.estimated1rm)]]), turn(read))
    expect(v.ok).toBe(false)
  })

  it('refuses a stretch that mixes the two lifts', () => {
    const mixed = [bench[0], rows[1], bench[1]]
    const v = checkChart(chart(mixed.map(r => r.date), [['Estimated 1RM', mixed.map(r => r.estimated1rm)]]), turn(read))
    expect(v.ok).toBe(false)
  })

  it('says rows of more than one lift when the values are real but mixed', () => {
    const mixed = [rows[0], rows[1], rows[2], rows[3]]
    const v = checkChart(chart(mixed.map(r => r.date), [['Estimated 1RM', mixed.map(r => r.estimated1rm)]]), turn(read))
    expect(msg(v)).toMatch(/more than one exercise/)
  })

  it('still refuses a bench run that skips a bench row', () => {
    const skip = bench.filter((_, i) => i !== 2)
    expect(checkChart(chart(skip.map(r => r.date), [['Estimated 1RM', skip.map(r => r.estimated1rm)]]), turn(read)).ok).toBe(false)
  })
})

// ---- A2: a figure under the wrong meaning --------------------------------------------------------------
describe('A2: a figure says which object of the result it is from', () => {
  const day = result('getNutritionDay', {
    date: '2026-12-01', eatenKcal: 2100,
    totals: { calories: 2100, proteinG: 150, carbsG: 210, fatG: 70 },
    targets: { calories: 2300, proteinG: 160, carbsG: 250, fatG: 75 },
  })
  const bar = (labels: string[], series: Array<[string, number[]]>, title?: string) => chart(labels, series, 'bar', title)

  it('refuses a bar titled "eaten" over the targets', () => {
    const v = checkChart(bar(['Protein', 'Carbs', 'Fat'], [['Grams', [160, 250, 75]]], 'Protein eaten today'), turn(day))
    expect(v.ok).toBe(false)
  })

  it('refuses figures with no word of which object they are from', () => {
    const v = checkChart(bar(['Protein', 'Carbs', 'Fat'], [['Grams', [150, 210, 70]]]), turn(day))
    expect(msg(v)).toMatch(/more than one part of the result/)
  })

  it('refuses the series "Eaten" and "Target" swapped', () => {
    const v = checkChart(bar(['Protein', 'Carbs', 'Fat'], [['Eaten', [160, 250, 75]], ['Target', [150, 210, 70]]]), turn(day))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/wrong word/)
  })

  it('passes series "Eaten" and "Target", and prints both words', () => {
    const v = checkChart(bar(['Protein', 'Carbs', 'Fat'], [['Eaten', [150, 210, 70]], ['Target', [160, 250, 75]]]), turn(day))
    expect(v.ok && v.output.source).toBe('From your food log: protein and carbs and fat (eaten and target)')
  })

  it('passes the two-label form: labels "Eaten" and "Target" for one field', () => {
    const v = checkChart(bar(['Eaten', 'Target'], [['Protein', [150, 160]]]), turn(day))
    expect(v.ok && v.output.source).toBe('From your food log: protein (eaten and target)')
    expect(checkChart(bar(['Target', 'Eaten'], [['Protein', [150, 160]]]), turn(day)).ok).toBe(false)
  })

  it('passes a word beside the field in the label ("Protein eaten")', () => {
    expect(checkChart(bar(['Protein eaten', 'Protein target'], [['Grams', [150, 160]]]), turn(day)).ok).toBe(true)
  })

  it('needs no word for a field that is under one object only', () => {
    const one = result('getNutritionDay', { date: '2026-12-01', totals: { proteinG: 150, carbsG: 210, fatG: 70 } })
    expect(checkChart(bar(['Protein', 'Carbs', 'Fat'], [['Grams', [150, 210, 70]]]), turn(one)).ok).toBe(true)
  })

  it('tells current from past in getProgressVsPast', () => {
    const progress = result('getProgressVsPast', { period: 'month', current: { sessionCount: 11, totalVolumeKg: 41000 }, past: { sessionCount: 9, totalVolumeKg: 35000 } })
    expect(checkChart(bar(['Current', 'Past'], [['Total volume', [41000, 35000]]]), turn(progress)).ok).toBe(true)
    expect(checkChart(bar(['Past', 'Current'], [['Total volume', [41000, 35000]]]), turn(progress)).ok).toBe(false)
  })
})

// ---- A3: a series named for another field ---------------------------------------------------------------
describe('A3: a series name is not the plain name of a different field of the same rows', () => {
  const daily = Array.from({ length: 5 }, (_, i) => ({ date: iso(11, 20 + i), readiness: 70 + i, sleepScore: 80 + i * 2, activityScore: 60 + i, tempDeviationC: null }))
  const read = result('getRecoveryData', { daily })
  const labels = daily.map(d => d.date)
  it('refuses "Readiness" over sleep score values, and says so', () => {
    const v = checkChart(chart(labels, [['Readiness', daily.map(d => d.sleepScore)]]), turn(read))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/Readiness/)
  })
  it('passes the right name, and a name that is no field\'s', () => {
    expect(checkChart(chart(labels, [['Sleep score', daily.map(d => d.sleepScore)]]), turn(read)).ok).toBe(true)
    expect(checkChart(chart(labels, [['Last night', daily.map(d => d.sleepScore)]]), turn(read)).ok).toBe(true)
  })
})

// ---- A4: the source line names the right dates ------------------------------------------------------------
describe('A4: ambiguous labels, and years in a range', () => {
  const flat = Array.from({ length: 14 }, (_, i) => ({ date: iso(11, 9 + i), weightKg: 72.5 }))
  const read = result('getRecoveryData', { bodyMetrics: flat })
  it('refuses weekday-only labels that fit two weeks of a constant field', () => {
    // 9 Nov 2026 is a Monday: both weeks run Mon..Sun.
    const v = checkChart(chart(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], [['Weight', Array(7).fill(72.5)]]), turn(read))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/more than one stretch/)
  })
  it('passes dated labels of the same constant field, and prints the second week\'s range', () => {
    const second = flat.slice(7)
    const v = checkChart(chart(second.map(r => r.date), [['Weight', Array(7).fill(72.5)]]), turn(read))
    expect(v.ok && v.output.source).toBe('From your recovery data: weight, 16 Nov to 22 Nov')
  })
  it('prints the years when a range crosses a new year or lasts a year', () => {
    const across = [{ date: '2026-12-30', weightKg: 71 }, { date: '2026-12-31', weightKg: 71.4 }, { date: '2027-01-01', weightKg: 71.2 }]
    const v = checkChart(chart(across.map(r => r.date), [['Weight', across.map(r => r.weightKg)]]), turn(result('getRecoveryData', { bodyMetrics: across })))
    expect(v.ok && v.output.source).toBe('From your recovery data: weight, 30 Dec 2026 to 1 Jan 2027')
    const long = [{ date: '2025-12-01', weightKg: 80 }, { date: '2026-12-01', weightKg: 78 }]
    const w = checkChart(chart(long.map(r => r.date), [['Weight', [80, 78]]]), turn(result('getRecoveryData', { bodyMetrics: long })))
    expect(w.ok && w.output.source).toBe('From your recovery data: weight, 1 Dec 2025 to 1 Dec 2026')
  })
})

// ---- B5: two series with different empty days --------------------------------------------------------------
describe('B5: the rows where every charted field has a value', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    date: iso(12, 1 + i), hrvMs: i === 3 ? null : 40 + i, restingHrBpm: 50 + (i % 4), spo2Pct: 96, steps: 5000 + i * 100, weightKg: 71 + i / 10,
  }))
  const read = result('getRecoveryData', { bodyMetrics: rows })
  const both = rows.filter(r => r.hrvMs != null)
  it('passes both series with the empty day dropped from each', () => {
    const v = checkChart(chart(both.map(r => r.date), [['HRV', both.map(r => r.hrvMs as number)], ['Resting heart rate', both.map(r => r.restingHrBpm)]]), turn(read))
    expect(v.ok && v.output.source).toBe('From your recovery data: HRV and resting heart rate, 1 Dec to 8 Dec')
  })
  it('refuses the same two series with the day kept in one, and says why', () => {
    const v = checkChart(chart(rows.map(r => r.date), [['Resting heart rate', rows.map(r => r.restingHrBpm)], ['HRV', both.map(r => r.hrvMs as number)]]), turn(read))
    expect(v.ok).toBe(false)
  })
  it('says "different empty days" when each series fits alone but not together', () => {
    // Resting heart rate over the 8 days, HRV over the 7 days that have one, under the 7 labels of the days that have both:
    const labels = both.map(r => r.date)
    const v = checkChart(chart(labels, [['HRV', both.map(r => r.hrvMs as number)], ['Resting heart rate', rows.slice(0, 7).map(r => r.restingHrBpm)]]), turn(read))
    expect(v.ok).toBe(false)
    expect(msg(v)).toMatch(/different empty days/)
  })
})

// ---- B6: natural date labels ---------------------------------------------------------------------------
describe('B6: every unambiguous way of writing the row\'s own date', () => {
  const rows = [{ date: '2026-12-01', weightKg: 71.2 }, { date: '2026-12-02', weightKg: 71 }, { date: '2026-12-03', weightKg: 70.8 }]
  const read = result('getRecoveryData', { bodyMetrics: rows })
  const c = (labels: string[]) => chart(labels, [['Weight', [71.2, 71, 70.8]]])
  it.each([
    ['Dec 1', ['Dec 1', 'Dec 2', 'Dec 3']],
    ['Tue 1 Dec', ['Tue 1 Dec', 'Wed 2 Dec', 'Thu 3 Dec']],
    ['1st Dec', ['1st Dec', '2nd Dec', '3rd Dec']],
    ['December 1', ['December 1', 'December 2', 'December 3']],
    ['01 Dec', ['01 Dec', '02 Dec', '03 Dec']],
    ['Tuesday 1 Dec 2026', ['Tuesday 1 Dec 2026', 'Wednesday 2 Dec 2026', 'Thursday 3 Dec 2026']],
    ['Tuesday, December 1st, 2026', ['Tuesday, December 1st, 2026', 'Wednesday, December 2nd, 2026', 'Thursday, December 3rd, 2026']],
    ['1 December', ['1 December', '2 December', '3 December']],
    ['Dec. 1', ['Dec. 1', 'Dec. 2', 'Dec. 3']],
    ['full weekday alone', ['Tuesday', 'Wednesday', 'Thursday']],
    ['the old forms', ['1 Dec', 'Wed, 2 Dec', 'Thu']],
  ])('passes %s', (_n, labels) => {
    expect(checkChart(c(labels), turn(read)).ok).toBe(true)
  })
  it.each([
    ['numeric day and month', ['1/12', '2/12', '3/12']],
    ['the wrong weekday', ['Wed 1 Dec', 'Thu 2 Dec', 'Fri 3 Dec']],
    ['the wrong year', ['1 Dec 2025', '2 Dec 2025', '3 Dec 2025']],
    ['a month with no day', ['Dec', 'Dec', 'Dec']],
    ['a bare number', ['1', '2', '3']],
    ['the wrong month', ['Nov 1', 'Nov 2', 'Nov 3']],
  ])('refuses %s', (_n, labels) => {
    expect(checkChart(c(labels), turn(read)).ok).toBe(false)
  })
  it('reads a weekday-keyed result by the long weekday too', () => {
    const wk = result('getDayOfWeekTrends', { avgVolumeByWeekday: { Mon: 100, Tue: 200, Wed: 300, Thu: 400, Fri: 500, Sat: 600, Sun: 700 } })
    const ok = checkChart(chart(['Friday', 'Saturday'], [['Volume', [500, 600]]], 'bar'), turn(wk))
    expect(ok.ok).toBe(true)
    expect(checkChart(chart(['Fri', 'Sat'], [['Volume', [500, 600]]], 'bar'), turn(wk)).ok).toBe(true)
  })
  it('reads one label in one place', () => {
    expect(labelNamesDay(readLabel('Tue 1st December'), dateParts('2026-12-01')!)).toBe(true)
    expect(labelNamesDay(readLabel('1/12'), dateParts('2026-12-01')!)).toBe(false)
  })
})

// ---- B7: units and common words in figure labels -----------------------------------------------------------
describe('B7: a unit after the name, and the obvious synonyms', () => {
  const day = result('getNutritionDay', { date: '2026-12-01', totals: { proteinG: 150, carbsG: 210, fatG: 70 } })
  const lifts = result('getPersonalRecords', { records: { Squat: { estimated1rm: 140, unit: 'kg' }, Deadlift: { estimated1rm: 180, unit: 'kg' } } })
  const energy = result('getEnergyBalance', { date: '2026-12-01', available: true, eatenKcal: 2100, burnedKcal: 2600 })
  it('passes "Protein (g)" and "Squat (kg)"', () => {
    expect(checkChart(chart(['Protein (g)', 'Carbs (g)', 'Fat (g)'], [['Grams', [150, 210, 70]]], 'bar'), turn(day)).ok).toBe(true)
    expect(checkChart(chart(['Squat (kg)', 'Deadlift (kg)'], [['Estimated 1RM', [140, 180]]], 'bar'), turn(lifts)).ok).toBe(true)
    expect(checkChart(chart(['Squat kg', 'Deadlift kg'], [['Estimated 1RM', [140, 180]]], 'bar'), turn(lifts)).ok).toBe(true)
  })
  it('refuses another unit than the field\'s own', () => {
    expect(checkChart(chart(['Squat (lb)', 'Deadlift (lb)'], [['Estimated 1RM', [140, 180]]], 'bar'), turn(lifts)).ok).toBe(false)
  })
  it('passes "Calories in" and "Calories out" for eaten and burned', () => {
    expect(checkChart(chart(['Calories in', 'Calories out'], [['Kcal', [2100, 2600]]], 'bar'), turn(energy)).ok).toBe(true)
    expect(checkChart(chart(['Eaten', 'Burned'], [['Kcal', [2100, 2600]]], 'bar'), turn(energy)).ok).toBe(true)
    expect(checkChart(chart(['Calories out', 'Calories in'], [['Kcal', [2100, 2600]]], 'bar'), turn(energy)).ok).toBe(false)
  })
})

// ---- B8: rows keyed by something other than a date --------------------------------------------------------------
describe('B8: day type, band and month keys', () => {
  it('reads a meal plan\'s variants by dayType', () => {
    const plan = result('getMealPlan', { available: true, name: 'Plan', mealsPerDay: 4, variants: [
      { dayType: 'training', calories: 2600, proteinG: 180, carbsG: 300, fatG: 70, meals: [] },
      { dayType: 'rest', calories: 2200, proteinG: 170, carbsG: 220, fatG: 65, meals: [] },
    ] })
    expect(checkChart(chart(['Training', 'Rest'], [['Calories', [2600, 2200]]], 'bar'), turn(plan)).ok).toBe(true)
    expect(checkChart(chart(['Training day', 'Rest day'], [['Calories', [2600, 2200]]], 'bar'), turn(plan)).ok).toBe(true)
    expect(checkChart(chart(['Rest', 'Training'], [['Calories', [2600, 2200]]], 'bar'), turn(plan)).ok).toBe(false)
  })
  it('reads the heart-rate recovery bands by label', () => {
    const profile = result('getHrRecoveryProfile', { bands: [
      { label: '120-149', n: 12, medianRateBpmMin: 28, medianSecToResting: 70, recoveredPct: 80, bySource: { set_rest: 12 } },
      { label: '150+', n: 5, medianRateBpmMin: 33, medianSecToResting: 95, recoveredPct: 60, bySource: { set_rest: 5 } },
    ], totalEpisodes: 17, informativeShare: 0.4, trend: [] })
    const v = checkChart(chart(['120-149', '150+'], [['Recovery rate', [28, 33]]], 'bar'), turn(profile))
    expect(v.ok && v.output.source).toBe('From your heart-rate recovery: recovery rate')
  })
  it('reads the trend\'s months by period, in a real shape ([{label, points[]}])', () => {
    const profile = result('getHrRecoveryProfile', { bands: [], totalEpisodes: 0, informativeShare: null, trend: [
      { label: '120-149', points: [
        { period: '2026-09', medianRateBpmMin: 25, n: 4 }, { period: '2026-10', medianRateBpmMin: 27, n: 6 }, { period: '2026-11', medianRateBpmMin: 29, n: 5 },
      ] },
      { label: '150+', points: [
        { period: '2026-09', medianRateBpmMin: 30, n: 2 }, { period: '2026-10', medianRateBpmMin: 31, n: 3 }, { period: '2026-11', medianRateBpmMin: 34, n: 2 },
      ] },
    ] })
    for (const labels of [['2026-09', '2026-10', '2026-11'], ['Sep', 'Oct', 'Nov'], ['September 2026', 'October 2026', 'November 2026'], ['Sep 2026', 'Oct 2026', 'Nov 2026']]) {
      const v = checkChart(chart(labels, [['Recovery rate', [25, 27, 29]]]), turn(profile))
      expect(v.ok && v.output.source, labels.join()).toBe('From your heart-rate recovery: 120-149 recovery rate, Sep 2026 to Nov 2026')
    }
    expect(checkChart(chart(['Oct', 'Nov', 'Dec'], [['Recovery rate', [25, 27, 29]]]), turn(profile)).ok).toBe(false)
    // The two bands hold different values, so the other band's rate is a different series.
    expect(checkChart(chart(['Sep', 'Oct', 'Nov'], [['Recovery rate', [30, 31, 34]]]), turn(profile)).ok).toBe(true)
  })
})

// ---- B9: a number in a field's own name ---------------------------------------------------------------------
describe('B9: a number that is part of the field\'s own plain name is not a claim', () => {
  const read = result('getWorkoutHrTrends', { byExercise: [
    { exerciseName: 'Squat', exerciseId: null, sessions: 5, coveredSets: 20, lastDate: '2026-12-01', avgPeakBpm: 150, avgDrop60: 31, avgPctHrrAtRestEnd: 72, avgSecToPreset: 80 },
    { exerciseName: 'Deadlift', exerciseId: null, sessions: 4, coveredSets: 12, lastDate: '2026-11-28', avgPeakBpm: 158, avgDrop60: 27, avgPctHrrAtRestEnd: 66, avgSecToPreset: 95 },
  ] })
  it('passes "Average drop at 60 s" over avgDrop60', () => {
    const v = checkChart(chart(['Squat', 'Deadlift'], [['Average drop at 60 s', [31, 27]]], 'bar'), turn(read))
    expect(v.ok && v.output.source).toBe('From your workout heart rate: average drop at 60 s')
  })
  it('still refuses a claim about 60', () => {
    expect(checkChart(chart(['Squat', 'Deadlift'], [['Dropped 60 bpm', [31, 27]]], 'bar'), turn(read)).ok).toBe(false)
  })
})

// ---- B10: the refusal texts --------------------------------------------------------------------------------------
describe('B10: each fault has its own short refusal that says what is accepted', () => {
  const rows = [{ date: '2026-12-01', weightKg: 71.2 }, { date: '2026-12-02', weightKg: 71 }, { date: '2026-12-03', weightKg: 70.8 }]
  const read = result('getRecoveryData', { bodyMetrics: rows })
  const day = result('getNutritionDay', { date: '2026-12-01', totals: { proteinG: 150, carbsG: 210, fatG: 70 } })
  it('labels: names the accepted date forms', () => {
    const m = msg(checkChart(chart(['a', 'b', 'c'], [['Weight', [71.2, 71, 70.8]]]), turn(read)))
    expect(m).toMatch(/2026-12-01/)
    expect(m).toMatch(/1 Dec/)
    expect(m).toMatch(/Dec 1/)
  })
  it('figure labels: names the field or the subject', () => {
    const m = msg(checkChart(chart(['One', 'Two', 'Three'], [['Grams', [150, 210, 70]]], 'bar'), turn(day)))
    expect(m).toMatch(/Name each figure by its field or its subject/)
  })
  it('a value only in an earlier turn: read the tool again this turn', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: 'weights' }, { role: 'tool', content: [result('getRecoveryData', { bodyMetrics: rows })] },
      { role: 'user', content: 'chart it again' },
    ]
    const m = msg(checkChart(chart(['2026-12-01', '2026-12-02', '2026-12-03'], [['Weight', [71.2, 71, 70.8]]]), messages))
    expect(m).toMatch(/Read the tool again this turn/)
  })
  it('a value no read had keeps its own text', () => {
    const m = msg(checkChart(chart(['2026-12-01'], [['Weight', [99.9]]]), turn(read)))
    expect(m).toMatch(/not in any result you read: 99\.9/)
  })
  it('each message is short', () => {
    const all = [
      msg(checkChart(chart(['a', 'b', 'c'], [['Weight', [71.2, 71, 70.8]]]), turn(read))),
      msg(checkChart(chart(['2026-12-01', '2026-12-02', '2026-12-03'], [['Weight', [71, 71.2, 70.8]]]), turn(read))),
    ]
    for (const m of all) expect(m.length).toBeLessThan(520)
  })
})

// ---- D12: plain names ---------------------------------------------------------------------------------------------
describe('D12: every field the tools return has a plain name, or prints none', () => {
  const src = (tool: string, set: Record<string, unknown[]>, labels: string[], key: string, data: number[]) => {
    const v = checkChart(chart(labels, [['Series', data]]), turn(result(tool, set)))
    return v.ok ? v.output.source : msg(v)
  }
  const d = (n: number) => iso(12, n)
  it.each([
    ['spo2Pct', 'SpO2'], ['highMinutes', 'high-stress minutes'], ['stepsKcal', 'step calories'], ['deficitFromWeightKg', 'weight the deficit is based on'],
    ['avgPctHrrAtRestEnd', 'average heart rate reserve recovered'],
  ])('%s prints "%s"', (key, name) => {
    const rows = [{ date: d(1), [key]: 3.5 }, { date: d(2), [key]: 4.5 }, { date: d(3), [key]: 5.5 }]
    expect(src('getRecoveryData', { bodyMetrics: rows }, [d(1), d(2), d(3)], key, [3.5, 4.5, 5.5])).toBe(`From your recovery data: ${name}, 1 Dec to 3 Dec`)
  })
  it('names the two different "level" fields, and the illness "score", apart', () => {
    const stress = [{ date: d(1), level: 0.2 }, { date: d(2), level: -0.4 }]
    const res = [{ date: d(1), level: 3 }, { date: d(2), level: 4 }]
    const ill = [{ date: d(1), score: 61 }, { date: d(2), score: 64 }]
    expect(src('getRecoveryData', { daytimeStress: stress }, [d(1), d(2)], 'level', [0.2, -0.4])).toContain('stress level')
    expect(src('getRecoveryData', { resilience: res }, [d(1), d(2)], 'level', [3, 4])).toContain('resilience level')
    expect(src('getRecoveryData', { illnessRadar: ill }, [d(1), d(2)], 'score', [61, 64])).toContain('illness score')
  })
  it('prints nothing for a field with no name, never a split identifier', () => {
    const rows = [{ date: d(1), someOddField: 3.5 }, { date: d(2), someOddField: 4.5 }]
    expect(src('getRecoveryData', { bodyMetrics: rows }, [d(1), d(2)], 'someOddField', [3.5, 4.5])).toBe('From your recovery data: 1 Dec to 2 Dec')
  })
  it('prefers hrvMs of bodyMetrics over an equal overnightHrvMs, unless the series is named overnight', () => {
    const body = Array.from({ length: 3 }, (_, i) => ({ date: d(1 + i), hrvMs: 40 + i }))
    const sleep = Array.from({ length: 3 }, (_, i) => ({ date: d(1 + i), durationHours: 7, efficiencyPct: 90, overnightHrvMs: 40 + i, lowestHrBpm: 48 }))
    const read = result('getRecoveryData', { sleepSessions: sleep, bodyMetrics: body })
    const labels = [d(1), d(2), d(3)]
    expect(checkChart(chart(labels, [['HRV', [40, 41, 42]]]), turn(read)).ok && true).toBe(true)
    const plain = checkChart(chart(labels, [['HRV', [40, 41, 42]]]), turn(read))
    expect(plain.ok && plain.output.source).toBe('From your recovery data: HRV, 1 Dec to 3 Dec')
    const named = checkChart(chart(labels, [['Overnight HRV', [40, 41, 42]]]), turn(read))
    expect(named.ok && named.output.source).toBe('From your recovery data: overnight HRV, 1 Dec to 3 Dec')
  })
  it('a scalar chart names every field, not the first three', () => {
    const energy = result('getEnergyBalance', { date: d(1), available: true, eatenKcal: 2100, burnedKcal: 2600, restingBurnKcal: 1800, movementKcal: 800, netKcal: -500 })
    const v = checkChart(chart(['Eaten', 'Burned', 'Resting burn', 'Movement'], [['Kcal', [2100, 2600, 1800, 800]]], 'bar'), turn(energy))
    expect(v.ok && v.output.source).toBe('From your energy balance: eaten and burned and resting burn and movement')
  })
})

// ---- D13: speed ---------------------------------------------------------------------------------------------------
describe('D13: constant fields at 365 rows', () => {
  // Every field the same constant: every run of every field fits by value, so every label is compared.
  const rows = Array.from({ length: 365 }, (_, i) => ({
    date: shiftDateStr('2026-01-01', i), hrvMs: 50, restingHrBpm: 50, spo2Pct: 50,
  }))
  const read = result('getRecoveryData', { bodyMetrics: rows })
  const say = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { ...o, timeZone: 'UTC' })
  const series = (n: number): Array<[string, number[]]> => [['HRV', Array(n).fill(50)], ['Resting heart rate', Array(n).fill(50)], ['SpO2', Array(n).fill(50)]]

  it('checks three constant series over a year, labelled the way the app writes days', () => {
    const t0 = performance.now()
    const v = checkChart(chart(rows.map(r => say(r.date, { weekday: 'short', day: 'numeric', month: 'short' })), series(365)), turn(read))
    const ms = performance.now() - t0
    console.info(`[4412 timing] 365 rows, three constant series, dated labels: ${ms.toFixed(0)} ms`)
    expect(v.ok).toBe(true)
    expect(ms).toBeLessThan(1000)
  })

  it('refuses weekday-only labels that fit many stretches, without taking seconds over it', () => {
    const t0 = performance.now()
    const v = checkChart(chart(rows.slice(0, 200).map(r => say(r.date, { weekday: 'short' })), series(200)), turn(read))
    const ms = performance.now() - t0
    console.info(`[4412 timing] 365 rows, 200 weekday labels, three constant series: ${ms.toFixed(0)} ms`)
    expect(v.ok).toBe(false)
    expect(ms).toBeLessThan(1000)
  })
})
