// #5063: one chart may compare two muscles, or two lifts, when each series is one subject's rows of the
// same field of one read, under the same dates. Every value is still checked against the row with that
// subject and that date. No model call is made. Made-up numbers.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'

const turn = (tool: string, value: unknown): ModelMessage[] => [
  { role: 'user', content: 'chart it' },
  { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: tool, output: { type: 'json', value } as ToolResultPart['output'] }] },
]
const chart = (labels: string[], series: Array<[string, number[]]>, title = 'Weekly Chest & Back Volume') =>
  ({ kind: 'chart' as const, chartType: 'line' as const, labels, title, datasets: series.map(([label, data]) => ({ label, data })) })

const DATES = ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']
const BACK = [1200, 1260, 1320, 1380, 1440, 1500, null]
const CHEST = [1440, 1500, 1560, 1620, 1680, 1740, null]
const rowsOf = (back: Array<number | null>, chest: Array<number | null>) => DATES.flatMap((date, i) =>
  ([['back', back[i]], ['chest', chest[i]]] as const).map(([muscleName, v]) => (
    { date, muscleName, partial: i === 6, daysWithData: v == null ? 0 : 1, totalVolumeKg: v })))
const read = (rows = rowsOf(BACK, CHEST)) => turn('getTrendSeries', { metric: 'training_volume', unit: 'kg', bucket: 'week', rows })

const six = DATES.slice(0, 6)
const chest = CHEST.slice(0, 6) as number[]
const back = BACK.slice(0, 6) as number[]
const both = (c = chest, b = back) => chart(six, [['Chest Volume (kg)', c], ['Back Volume (kg)', b]])

describe('two muscles from one read, on the same dates', () => {
  it('is shown, and the source line names both', () => {
    const v = checkChart(both(), read())
    expect(v).toMatchObject({ ok: true, output: { status: 'shown', unit: 'kg' } })
    expect(v.ok && v.output.source).toMatch(/chest and back/)
  })

  it('refuses swapped series', () => {
    expect(checkChart(both(back, chest), read()).ok).toBe(false)
  })

  it('refuses one value borrowed from the other muscle', () => {
    expect(checkChart(both([...chest.slice(0, 5), back[5]]), read()).ok).toBe(false)
  })

  it('refuses a series whose name does not say its muscle', () => {
    expect(checkChart(chart(six, [['Volume', chest], ['Back Volume (kg)', back]]), read()).ok).toBe(false)
  })

  it('refuses a week moved to another date', () => {
    const labels = [...six.slice(0, 5), '2026-12-21']
    expect(checkChart(chart(labels, [['Chest', chest], ['Back', back]]), read()).ok).toBe(false)
  })

  it('leaves a week one muscle has no value for out of both', () => {
    const gap = rowsOf(BACK, CHEST.map((v, i) => (i === 2 ? null : v)))
    const without = <T,>(a: T[]) => a.filter((_, i) => i !== 2)
    expect(checkChart(chart(without(six), [['Chest', without(chest)], ['Back', without(back)]]), read(gap)).ok).toBe(true)
  })

  it('refuses when one muscle has no row at all for a week inside the chart', () => {
    const gap = rowsOf(BACK, CHEST).filter(r => !(r.muscleName === 'chest' && r.date === DATES[2]))
    const without = <T,>(a: T[]) => a.filter((_, i) => i !== 2)
    expect(checkChart(chart(without(six), [['Chest', without(chest)], ['Back', without(back)]]), read(gap)).ok).toBe(false)
  })
})

describe('two lifts from one read', () => {
  const dates = ['2026-12-01', '2026-12-08', '2026-12-15']
  const matches = dates.flatMap((date, i) => [
    { date, exercise: 'Barbell Bench Press', weightKg: 60 + i },
    { date, exercise: 'Barbell Incline Bench Press', weightKg: 40 + i },
  ])
  const value = { exerciseName: 'bench press', matches }
  const c = (a: number[], b: number[]) => chart(dates, [['Bench press', a], ['Incline bench press', b]], 'Bench press and incline bench press')

  it('is shown, and swapped series are refused', () => {
    expect(checkChart(c([60, 61, 62], [40, 41, 42]), turn('getWorkoutsByExercise', value))).toMatchObject({ ok: true })
    expect(checkChart(c([40, 41, 42], [60, 61, 62]), turn('getWorkoutsByExercise', value)).ok).toBe(false)
  })

  const ask = (first: string, title: string) =>
    checkChart(chart(dates, [[first, [60, 61, 62]], ['Incline bench press', [40, 41, 42]]], title), turn('getWorkoutsByExercise', value))

  it('refuses equipment the lift does not have, in a series name or the title', () => {
    expect(ask('Dumbbell bench press', 'Bench press and incline bench press').ok).toBe(false)
    expect(ask('DB bench press', 'Bench press and incline bench press').ok).toBe(false)
    expect(ask('Bench press', 'Dumbbell bench press and incline bench press').ok).toBe(false)
    expect(ask('Bench press', 'Bench press and incline bench press (dumbbell)').ok).toBe(false)
  })

  it('takes its own equipment word, or none', () => {
    expect(ask('Barbell bench press', 'Barbell bench press and incline bench press').ok).toBe(true)
    expect(ask('BB bench press', 'Bench press and incline bench press').ok).toBe(true)
  })

  it('refuses the same on a chart of one lift', () => {
    const one = { exerciseName: 'bench press', matches: matches.filter(m => m.exercise === 'Barbell Bench Press') }
    const only = (title: string) => checkChart(chart(dates, [['Weight', [60, 61, 62]]], title), turn('getWorkoutsByExercise', one))
    expect(only('Dumbbell bench press').ok).toBe(false)
    expect(only('Barbell bench press')).toMatchObject({ ok: true })
  })
})

describe('equipment a lift\'s own name does not say', () => {
  const dates = ['2026-12-01', '2026-12-08', '2026-12-15']
  const of = (...lifts: string[]) => turn('getWorkoutsByExercise', {
    exerciseName: 'made up', matches: dates.flatMap((date, i) => lifts.map((exercise, n) => ({ date, exercise, weightKg: 60 - n * 15 + i }))),
  })
  const values = (n: number) => dates.map((_, i) => 60 - n * 15 + i)

  it.each([
    ['Leg Press', 'Machine leg press'], ['Leg Press', 'Leg press on the machine'], ['Lat Pulldown', 'Cable lat pulldown'],
    ['Incline Bench Press', 'Barbell incline bench press'], ['Cable Row', 'Cable machine row'], ['Smith Machine Squat', 'Smith machine squat'],
  ])('%s may be titled "%s"', (lift, title) => {
    expect(checkChart(chart(dates, [['Weight', values(0)]], title), of(lift))).toMatchObject({ ok: true })
  })

  it('may be said in a series beside a lift that does say its own', () => {
    const c = chart(dates, [['Machine leg press', values(0)], ['Barbell squat', values(1)]], 'Leg press and squat')
    expect(checkChart(c, of('Leg Press', 'Barbell Squat'))).toMatchObject({ ok: true })
  })

  it('holds each series to its own lift, not to any lift in the chart', () => {
    const c = (row: string) => chart(dates, [['Bench press', values(0)], [row, values(1)]], 'Weight by lift')
    const lifts = of('Barbell Bench Press', 'Dumbbell Row')
    expect(checkChart(c('Barbell row'), lifts).ok).toBe(false)
    expect(checkChart(c('Dumbbell row'), lifts)).toMatchObject({ ok: true })
    expect(checkChart(c('Row'), lifts)).toMatchObject({ ok: true })
  })
})
