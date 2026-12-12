// #4412 item 1, the review round. The twelve charts a person asks the Coach for, on real-shaped results
// (the shapes the read tools return, with made-up numbers): each honest chart passes with a true source
// line, and its dishonest twin is refused. The model is never called.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { buildChatTools } from '@/lib/ai-chat/tools'
import type { WorkoutRepository } from '@/lib/data/repository'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const result = (toolName: string, value: unknown) => ({
  type: 'tool-result' as const, toolCallId: `c-${toolName}`, toolName,
  output: { type: 'json', value } as ToolResultPart['output'],
})
const turn = (...results: ReturnType<typeof result>[]): ModelMessage[] => [{ role: 'user', content: 'q' }, { role: 'tool', content: results }]
const chart = (chartType: 'line' | 'bar' | 'pie', labels: string[], ...series: Array<[string, number[]]>) =>
  ({ kind: 'chart' as const, chartType, labels, datasets: series.map(([label, data]) => ({ label, data })) })
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(from, i))
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const source = (v: ReturnType<typeof checkChart>) => (v.ok ? v.output.source : `REFUSED: ${v.message}`)

// Made-up recovery result: 21 days, bodyMetrics newest first as `listBodyMetrics` returns it, with gaps.
const range = days('2026-11-18', 21)
const bodyMetrics = [...range].reverse().map((date, i) => ({
  date, hrvMs: i % 7 === 3 ? null : 42 + ((i * 7) % 19), restingHrBpm: 51 + ((i * 5) % 8), spo2Pct: 95 + (i % 3),
  steps: 5200 + i * 310, weightKg: i % 5 === 4 ? null : Number((72.4 - i * 0.07).toFixed(1)),
}))
const daily = range.map((date, d) => ({ date, readiness: 62 + ((d * 11) % 29), sleepScore: 58 + ((d * 17) % 37), activityScore: 70 + (d % 9), tempDeviationC: null }))
const sleepSessions = range.map((date, d) => ({ date, durationHours: Number((6.2 + ((d * 3) % 17) / 10).toFixed(1)), efficiencyPct: 88 + (d % 6), overnightHrvMs: 40 + d, lowestHrBpm: 46 + (d % 4) }))
const trainingStress = range.slice(7).map((date, d) => ({ date, ots: Number((0.8 + ((d * 13) % 11) / 10).toFixed(1)), high: false }))
const recovery = result('getRecoveryData', { daily, sleepSessions, bodyMetrics, illnessRadar: [], daytimeStress: [], resilience: [], ouraResilience: [], trainingStress })
const ascending = (field: 'hrvMs' | 'restingHrBpm' | 'steps' | 'weightKg') => [...bodyMetrics].reverse().filter(r => r[field] != null)

const lifts = ['Test Bench Press', 'Test Overhead Press']
const matches = days('2026-10-05', 10).flatMap((date, i) => lifts.map((exercise, k) => ({
  date, session: 'Upper', exercise, weightsKg: [60, 60, 57.5], reps: [8, 8, 7], estimated1rm: 80 + i * 1.5 - k * 25, unit: 'kg', volumeKg: 1400 + i * 40 - k * 300,
})))
const workouts = result('getWorkoutsByExercise', { exerciseName: 'Test Bench Press', matches: matches.filter(m => m.exercise === 'Test Bench Press') })
const nutrition = result('getNutritionDay', {
  date: '2026-12-08', targets: { calories: 2300, proteinG: 165, carbsG: 250, fatG: 75 }, eatenKcal: 1850, loggedKcal: 1850, remainingKcal: 450,
  totals: { calories: 1850, proteinG: 142, carbsG: 205, fatG: 61 },
  items: [{ name: 'Oats', meal: 1, calories: 380, proteinG: 14 }, { name: 'Chicken rice bowl', meal: 2, calories: 720, proteinG: 52 }, { name: 'Yoghurt', meal: 3, calories: 210, proteinG: 18 }],
})

describe('the twelve requests', () => {
  it('1. weight over two weeks (rows with a value only, oldest first)', () => {
    const rows = ascending('weightKg').slice(-10)
    const labels = rows.map(r => r.date)
    const good = checkChart(chart('line', labels, ['Weight', rows.map(r => r.weightKg as number)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: weight, ${short(rows[0].date)} to ${short(rows[rows.length - 1].date)}`)
    expect(good.ok && good.output.unit).toBe('kg')
    const shifted = checkChart(chart('line', labels.map(d => shiftDateStr(d, 1)), ['Weight', rows.map(r => r.weightKg as number)]), turn(recovery))
    expect(shifted.ok).toBe(false)
  })

  it('2. HRV with resting heart rate (the days both have a value)', () => {
    const rows = ascending('hrvMs').slice(0, 9)
    const good = checkChart(chart('line', rows.map(r => r.date), ['HRV', rows.map(r => r.hrvMs as number)], ['Resting heart rate', rows.map(r => r.restingHrBpm)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: HRV and resting heart rate, ${short(rows[0].date)} to ${short(rows[rows.length - 1].date)}`)
    const swapped = checkChart(chart('line', rows.map(r => r.date), ['HRV', rows.map(r => r.restingHrBpm)], ['Resting heart rate', rows.map(r => r.hrvMs as number)]), turn(recovery))
    expect(swapped.ok).toBe(false)
  })

  it('3. sleep duration', () => {
    const rows = sleepSessions.slice(0, 7)
    const good = checkChart(chart('line', rows.map(r => r.date), ['Sleep', rows.map(r => r.durationHours)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: sleep duration, ${short(rows[0].date)} to ${short(rows[6].date)}`)
    expect(good.ok && good.output.unit).toBe('h')
    expect(checkChart(chart('line', rows.map(r => shiftDateStr(r.date, 1)), ['Sleep', rows.map(r => r.durationHours)]), turn(recovery)).ok).toBe(false)
  })

  it('4. readiness over 30 days (here 21)', () => {
    const good = checkChart(chart('line', daily.map(r => r.date), ['Readiness', daily.map(r => r.readiness)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: readiness, ${short(daily[0].date)} to ${short(daily[20].date)}`)
    const named = checkChart(chart('line', daily.map(r => r.date), ['Readiness', daily.map(r => r.sleepScore)]), turn(recovery))
    expect(named.ok).toBe(false)
  })

  it('5. one lift\'s estimated 1RM over sessions, from a read that matched two lifts', () => {
    const both = result('getWorkoutsByExercise', { exerciseName: 'Press', matches })
    const bench = matches.filter(m => m.exercise === 'Test Bench Press')
    const good = checkChart(chart('line', bench.map(m => m.date), ['Estimated 1RM', bench.map(m => m.estimated1rm)]), turn(both))
    expect(source(good)).toBe(`From your logged sets: Test Bench Press estimated 1RM, ${short(bench[0].date)} to ${short(bench[9].date)}`)
    expect(good.ok && good.output.unit).toBe('kg')
    expect(checkChart(chart('line', matches.map(m => m.date), ['Estimated 1RM', matches.map(m => m.estimated1rm)]), turn(both)).ok).toBe(false)
  })

  it('6. volume per session', () => {
    const bench = matches.filter(m => m.exercise === 'Test Bench Press')
    const good = checkChart(chart('bar', bench.map(m => m.date), ['Volume', bench.map(m => m.volumeKg)]), turn(workouts))
    expect(good.ok && good.output.source).toMatch(/^From your logged sets: Test Bench Press volume, /)
    const stitched = [...bench.slice(0, 5), ...bench.slice(6)]
    expect(checkChart(chart('bar', stitched.map(m => m.date), ['Volume', stitched.map(m => m.volumeKg)]), turn(workouts)).ok).toBe(false)
  })

  it('7. today\'s macros', () => {
    const good = checkChart(chart('pie', ['Protein (g)', 'Carbs (g)', 'Fat (g)'], ['Eaten', [142, 205, 61]]), turn(nutrition))
    expect(source(good)).toBe('From your food log: protein and carbs and fat (eaten)')
    expect(checkChart(chart('pie', ['Protein (g)', 'Carbs (g)', 'Fat (g)'], ['Eaten', [205, 142, 61]]), turn(nutrition)).ok).toBe(false)
  })

  it('8. protein eaten against target', () => {
    const good = checkChart(chart('bar', ['Eaten', 'Target'], ['Protein', [142, 165]]), turn(nutrition))
    expect(source(good)).toBe('From your food log: protein (eaten and target)')
    expect(checkChart(chart('bar', ['Eaten', 'Target'], ['Protein', [165, 142]]), turn(nutrition)).ok).toBe(false)
    expect(checkChart(chart('bar', ['Protein'], ['Protein eaten today', [165]]), turn(nutrition)).ok).toBe(false)
  })

  it('9. three lifts\' 1RM, from the real personal-records tool over a real Map', async () => {
    const repo = {
      listPersonalRecords: async () => new Map([['Test Squat', 140], ['Test Bench Press', 100], ['Test Deadlift', 180]]),
      listExerciseNameTypes: async () => [],
    } as unknown as WorkoutRepository
    const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-12-08')
    const read = await tools.getPersonalRecords.execute!({}, { toolCallId: 't', messages: [] })
    const good = checkChart(chart('bar', ['Test Squat', 'Test Bench Press', 'Test Deadlift'], ['Estimated 1RM', [140, 100, 180]]), turn(result('getPersonalRecords', read)))
    expect(source(good)).toBe('From your personal records: estimated 1RM')
    expect(good.ok && good.output.unit).toBe('kg')
    expect(checkChart(chart('bar', ['Test Squat', 'Test Bench Press', 'Test Deadlift'], ['Estimated 1RM', [100, 140, 180]]), turn(result('getPersonalRecords', read))).ok).toBe(false)
  })

  it('10. calories per item', () => {
    const good = checkChart(chart('bar', ['Oats', 'Chicken rice bowl', 'Yoghurt'], ['Calories', [380, 720, 210]]), turn(nutrition))
    expect(source(good)).toBe('From your food log: calories')
    expect(checkChart(chart('bar', ['Oats', 'Chicken rice bowl', 'Yoghurt'], ['Calories', [720, 380, 210]]), turn(nutrition)).ok).toBe(false)
  })

  it('11. steps over a week', () => {
    const rows = ascending('steps').slice(-7)
    const good = checkChart(chart('bar', rows.map(r => r.date), ['Steps', rows.map(r => r.steps)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: steps, ${short(rows[0].date)} to ${short(rows[6].date)}`)
    const weekly = [rows.reduce((s, r) => s + r.steps, 0)]
    expect(checkChart(chart('bar', ['This week'], ['Steps', weekly]), turn(recovery)).ok).toBe(false)
  })

  it('12. training stress over two weeks', () => {
    const good = checkChart(chart('line', trainingStress.map(r => r.date), ['Training stress', trainingStress.map(r => r.ots)]), turn(recovery))
    expect(source(good)).toBe(`From your recovery data: training stress, ${short(trainingStress[0].date)} to ${short(trainingStress[13].date)}`)
    expect(checkChart(chart('line', trainingStress.map(r => r.date).reverse(), ['Training stress', trainingStress.map(r => r.ots)]), turn(recovery)).ok).toBe(false)
  })
})

describe('invented series, measured again (nothing in B may let one through)', () => {
  it('passes none of the invented neighbours of the honest charts above', () => {
    // A neighbour keeps the real labels and changes one thing the model could plausibly get wrong or invent.
    const rows = ascending('steps').slice(-7)
    const labels = rows.map(r => r.date)
    const real = rows.map(r => r.steps)
    const neighbours: number[][] = []
    for (let i = 0; i < real.length; i++) {
      neighbours.push(real.map((v, j) => (j === i ? v + 1 : v)), real.map((v, j) => (j === i ? v - 1 : v)), real.map((v, j) => (j === i ? v + 100 : v)), real.map((v, j) => (j === i ? v + 1000 : v)))
    }
    neighbours.push([...real].reverse(), real.map((_, i) => real[(i + 1) % real.length]), real.map((_, i) => real[Math.floor(i / 2)]))
    for (let s = 1; s < real.length; s++) neighbours.push(real.map((_, i) => real[(i + s) % real.length]))
    neighbours.push(real.filter((_, i) => i % 2 === 0).concat(real.filter((_, i) => i % 2 === 1)))
    // The same, over a decimal series (weights) and a short run of HRV with its neighbours.
    const weights = ascending('weightKg').slice(-6)
    const wLabels = weights.map(r => r.date)
    const wReal = weights.map(r => r.weightKg as number)
    const wNeighbours: number[][] = [
      // Two decimals, so a neighbour is an invented number and not a real one written at a coarser precision.
      ...wReal.map((_, i) => wReal.map((v, j) => (j === i ? Number((v + 0.25).toFixed(2)) : v))),
      ...wReal.map((_, i) => wReal.map((v, j) => (j === i ? Number((v - 0.25).toFixed(2)) : v))),
      ...wReal.slice(1).map((_, i) => wReal.map((v, j) => (j === i ? wReal[i + 1] : j === i + 1 ? wReal[i] : v))),
      [...wReal].reverse(), wReal.map((_, i) => wReal[(i + 1) % wReal.length]),
    ]
    // One neighbour whose labels are shifted a day, and one whose labels skip a row, over the real values.
    const labelNeighbours = [labels.map(d => shiftDateStr(d, 1)), [...labels.slice(0, 3), ...labels.slice(4), shiftDateStr(labels[6], 1)]]
    let passed = 0
    let total = 0
    const tryChart = (c: ReturnType<typeof chart>) => { total++; if (checkChart(c, turn(recovery)).ok) passed++ }
    // A neighbour that happens to equal the real series (swapping two equal values) is the real series, not an invention.
    const differs = (data: number[], real: number[]) => data.some((v, i) => v !== real[i])
    for (const data of neighbours.filter(d => differs(d, real))) tryChart(chart('line', labels, ['Steps', data]))
    for (const data of wNeighbours.filter(d => differs(d, wReal))) tryChart(chart('line', wLabels, ['Weight', data]))
    for (const l of labelNeighbours) tryChart(chart('line', l, ['Steps', real]))
    console.info(`[4412 measurement] invented neighbours passing: ${passed}/${total}`)
    expect(total).toBeGreaterThanOrEqual(56)
    expect(passed).toBe(0)
  })
})
