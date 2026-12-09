// #4412 item 1. A Coach chart series is one field of one result, under that result's own labels.
// The model is never called here: the check is a pure function of the chart and the tool results.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'

const result = (toolName: string, value: unknown) => ({
  type: 'tool-result' as const, toolCallId: `c-${toolName}`, toolName,
  output: { type: 'json', value } as ToolResultPart['output'],
})
const turn = (...results: ReturnType<typeof result>[]): ModelMessage[] => [
  { role: 'user', content: 'q' },
  { role: 'tool', content: results },
]
const day = (i: number) => `2026-11-${String(i + 1).padStart(2, '0')}`
const line = (labels: string[], ...series: number[][]) => ({
  kind: 'chart' as const, chartType: 'line' as const, labels,
  datasets: series.map((data, i) => ({ label: `Series ${i + 1}`.replace(/\d/, ''), data })),
})

// Made-up, recovery-shaped: 30 days, newest first as `listBodyMetrics` returns them.
const bodyMetrics = Array.from({ length: 30 }, (_, i) => {
  const d = 29 - i // newest first
  return {
    date: day(d), hrvMs: 40 + ((d * 7) % 23), restingHrBpm: 52 + ((d * 5) % 9),
    spo2Pct: 95 + (d % 4), steps: 4000 + d * 211, weightKg: d % 6 === 0 ? null : Number((70 + ((d * 13) % 17) / 10).toFixed(1)),
  }
})
const recovery = result('getRecoveryData', {
  daily: Array.from({ length: 30 }, (_, d) => ({ date: day(d), readiness: 60 + ((d * 11) % 31), sleepScore: 55 + ((d * 17) % 41), activityScore: null })),
  bodyMetrics,
})
const hrv = (from: number, n: number) => bodyMetrics.slice(from, from + n).map(m => m.hrvMs)
const dates = (from: number, n: number) => bodyMetrics.slice(from, from + n).map(m => m.date)

describe('a series is one field of one result', () => {
  it('passes the rows as returned (newest first) with their own dates', () => {
    expect(checkChart(line(dates(0, 5), hrv(0, 5)), turn(recovery)).ok).toBe(true)
  })

  it('passes the same rows reversed, oldest first', () => {
    expect(checkChart(line(dates(0, 5).reverse(), hrv(0, 5).reverse()), turn(recovery)).ok).toBe(true)
  })

  it('passes a run from the middle of the rows', () => {
    expect(checkChart(line(dates(10, 6), hrv(10, 6)), turn(recovery)).ok).toBe(true)
  })

  it('refuses real values under the wrong dates', () => {
    const v = checkChart(line(dates(1, 5), hrv(0, 5)), turn(recovery))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/labels do not match/)
  })

  it('refuses real values in a shuffled order, even under their own dates', () => {
    const order = [2, 0, 4, 1, 3]
    const v = checkChart(line(order.map(i => dates(0, 5)[i]), order.map(i => hrv(0, 5)[i])), turn(recovery))
    expect(v.ok).toBe(false)
  })

  it('refuses a run that skips a row that has a value', () => {
    const rows = bodyMetrics.slice(0, 6).filter((_, i) => i !== 2)
    const v = checkChart(line(rows.map(r => r.date), rows.map(r => r.hrvMs)), turn(recovery))
    expect(v.ok).toBe(false)
  })

  it('refuses values taken from two different fields', () => {
    const mixed = [bodyMetrics[0].hrvMs, bodyMetrics[1].restingHrBpm, bodyMetrics[2].hrvMs]
    expect(checkChart(line(dates(0, 3), mixed), turn(recovery)).ok).toBe(false)
  })

  it('refuses values taken from two different results', () => {
    const other = result('getEnergyBalance', { rows: [{ date: day(20), eatenKcal: 2100 }, { date: day(21), eatenKcal: 2200 }] })
    const mixed = [bodyMetrics[0].hrvMs, 2200]
    expect(checkChart(line([bodyMetrics[0].date, day(21)], mixed), turn(recovery, other)).ok).toBe(false)
  })

  it('lets a series skip rows with no value, and the labels skip them too', () => {
    const withValue = bodyMetrics.slice(3).filter(m => m.weightKg != null).slice(0, 5) // skips the day with none
    const ok = checkChart(line(withValue.map(m => m.date), withValue.map(m => m.weightKg as number)), turn(recovery))
    expect(ok.ok).toBe(true)
    // The same weights labelled with five consecutive dates (one of which has no weight) is refused.
    const bad = checkChart(line(dates(3, 5), withValue.map(m => m.weightKg as number)), turn(recovery))
    expect(bad.ok).toBe(false)
  })

  it('passes two series only when they are the same rows', () => {
    expect(checkChart(line(dates(0, 5), hrv(0, 5), bodyMetrics.slice(0, 5).map(m => m.restingHrBpm)), turn(recovery)).ok).toBe(true)
    const offset = bodyMetrics.slice(1, 6).map(m => m.restingHrBpm)
    expect(checkChart(line(dates(0, 5), hrv(0, 5), offset), turn(recovery)).ok).toBe(false)
  })
})

describe('labels are checked', () => {
  const rows = result('getRecoveryData', { bodyMetrics: [{ date: '2026-12-01', weightKg: 71.2 }, { date: '2026-12-02', weightKg: 71.0 }, { date: '2026-12-03', weightKg: 70.8 }] })
  const c = (labels: string[]) => line(labels, [71.2, 71.0, 70.8])

  it.each([
    ['the ISO day', ['2026-12-01', '2026-12-02', '2026-12-03']],
    ['the slash form', ['2026/12/01', '2026/12/02', '2026/12/03']],
    ['the date helper\'s short form', ['1 Dec', '2 Dec', '3 Dec']],
    ['the date helper\'s weekday form', ['Tue', 'Wed', 'Thu']],
    ['the short form in other case and with spaces', [' 1 dec ', '2 DEC', '3  Dec']],
  ])('passes %s', (_n, labels) => {
    expect(checkChart(c(labels), turn(rows)).ok).toBe(true)
  })

  it.each([
    ['a different day', ['2026-12-01', '2026-12-02', '2026-12-04']],
    ['a made-up word', ['Day one', 'Day two', 'Day three']],
    ['the right days in the wrong order', ['2026-12-03', '2026-12-02', '2026-12-01']],
  ])('refuses %s', (_n, labels) => {
    expect(checkChart(c(labels), turn(rows)).ok).toBe(false)
  })

  it('passes a name label ignoring case and surrounding spaces, and refuses another name', () => {
    const named = result('getPersonalRecords', { records: { 'Test Press': { estimated1rm: 80 }, 'Test Row': { estimated1rm: 90 } } })
    const chartOf = (labels: string[]) => ({ kind: 'chart' as const, chartType: 'bar' as const, labels, datasets: [{ label: 'Best', data: [80, 90] }] })
    expect(checkChart(chartOf([' test press', 'TEST ROW ']), turn(named)).ok).toBe(true)
    expect(checkChart(chartOf(['Test Row', 'Test Press']), turn(named)).ok).toBe(false)
    expect(checkChart(chartOf(['Bench', 'Row']), turn(named)).ok).toBe(false)
  })
})

describe('the source line and the refusal', () => {
  it('names the one tool and field, with the range from the matched rows', () => {
    const v = checkChart(line(dates(0, 3), hrv(0, 3)), turn(recovery))
    expect(v.ok && v.output.source).toBe('From your recovery data: HRV, 28 Nov to 30 Nov')
    expect(v.ok && v.output.unit).toBe('ms')
  })

  it('says in plain words which half is wrong', () => {
    const values = checkChart(line(dates(0, 3), [1, 2, 3].map(n => hrv(0, 1)[0] + n)), turn(recovery))
    expect(!values.ok && values.message).toMatch(/not one field of one tool result/)
    const labels = checkChart(line(dates(1, 3), hrv(0, 3)), turn(recovery))
    expect(!labels.ok && labels.message).toMatch(/labels do not match the rows/)
  })
})

describe('how loose the check is: invented values against a 30-day recovery-shaped result', () => {
  const labels = dates(0, 3)
  const passes = (data: number[]) => checkChart(line(labels, data), turn(recovery)).ok
  it('passes no invented whole-number series 0..100, and no invented one-decimal weight series', () => {
    const whole = Array.from({ length: 101 }, (_, n) => n).filter(n => passes([n, n, n])).length
    const weight = Array.from({ length: 301 }, (_, i) => 60 + i / 10).filter(w => passes([w, w, w])).length
    console.info(`[4412 measurement] whole numbers passing: ${whole}/101; one-decimal weights passing: ${weight}/301`)
    expect(whole).toBe(0)
    expect(weight).toBe(0)
  })
})

describe('a bar or pie of single figures (item 3)', () => {
  const bar = (labels: string[], data: number[], chartType: 'bar' | 'pie' = 'bar') =>
    ({ kind: 'chart' as const, chartType, labels, datasets: [{ label: 'Figure', data }] })
  const day1 = result('getNutritionDay', {
    date: '2026-12-01', eatenKcal: 2100,
    totals: { calories: 2100, proteinG: 150, carbsG: 210, fatG: 70 },
    targets: { calories: 2300, proteinG: 160, carbsG: 250, fatG: 75 },
  })
  const records = result('getPersonalRecords', { records: {
    'Test Press': { estimated1rm: 82.5, unit: 'kg' }, 'Test Row': { estimated1rm: 91, unit: 'kg' }, 'Test Curl': { estimated1rm: 40, unit: 'kg' },
  } })
  const oneLift = (name: string, oneRm: number) =>
    result('getWorkoutsByExercise', { exerciseName: name, matches: [{ date: '2026-12-01', exercise: name, estimated1rm: oneRm, unit: 'kg' }] })

  it('draws one day\'s protein, carbs and fat as a pie, labelled by the field\'s plain name', () => {
    // Protein is also a target in this result, so the series name carries the word of the object it is from (#4412 item 2).
    const v = checkChart({ ...bar(['Protein', 'Carbs', 'Fat'], [150, 210, 70], 'pie'), datasets: [{ label: 'Eaten', data: [150, 210, 70] }] }, turn(day1))
    expect(v).toEqual({ ok: true, output: { status: 'shown', checked: true, source: 'From your food log: protein and carbs and fat (eaten)', unit: 'g' } })
  })

  it('draws three lifts\' estimated 1RM from the records map, labelled by lift name, with a unit', () => {
    const v = checkChart(bar(['Test Press', 'Test Row', 'Test Curl'], [82.5, 91, 40]), turn(records))
    expect(v.ok && v.output).toMatchObject({ source: 'From your personal records: estimated 1RM', unit: 'kg' })
  })

  it('draws three lifts from three reads of one row each', () => {
    const v = checkChart(bar(['Alpha Lift', 'Beta Lift', 'Gamma Lift'], [60, 70, 80]),
      turn(oneLift('Alpha Lift', 60), oneLift('Beta Lift', 70), oneLift('Gamma Lift', 80)))
    expect(v.ok).toBe(true)
  })

  it('refuses a figure under another subject\'s name, and a name that is only part of the lift\'s', () => {
    expect(checkChart(bar(['Test Row', 'Test Press', 'Test Curl'], [82.5, 91, 40]), turn(records)).ok).toBe(false)
    expect(checkChart(bar(['Press', 'Row', 'Curl'], [82.5, 91, 40]), turn(records)).ok).toBe(false)
  })

  it('refuses a figure under the wrong field name, and a mix of the day\'s totals and its targets', () => {
    expect(checkChart(bar(['Protein', 'Carbs', 'Fat'], [210, 150, 70], 'pie'), turn(day1)).ok).toBe(false)
    expect(checkChart(bar(['Protein', 'Carbs', 'Fat'], [150, 250, 70], 'pie'), turn(day1)).ok).toBe(false)
  })

  it('refuses two figures under the same label, and a line chart of figures', () => {
    expect(checkChart(bar(['Protein', 'Protein'], [150, 150]), turn(day1)).ok).toBe(false)
    const line = { ...bar(['Protein', 'Carbs', 'Fat'], [150, 210, 70]), chartType: 'line' as const }
    expect(checkChart(line, turn(day1)).ok).toBe(false)
  })

  it('refuses a figure from a result that has several rows (that is a series, not a figure)', () => {
    const many = result('getWorkoutsByExercise', { exerciseName: 'Alpha Lift', matches: [
      { date: '2026-11-01', exercise: 'Alpha Lift', estimated1rm: 50 }, { date: '2026-12-01', exercise: 'Alpha Lift', estimated1rm: 60 },
    ] })
    expect(checkChart(bar(['Alpha Lift', 'Beta Lift'], [50, 70]), turn(many, oneLift('Beta Lift', 70))).ok).toBe(false)
  })
})

describe('what the model is told', () => {
  it('has one sentence in the renderChart description saying a chart is one field of one result', async () => {
    const { vi } = await import('vitest')
    vi.doMock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
    const { buildWidgetTools } = await import('../tools')
    const tools = buildWidgetTools({} as never, '00000000-0000-4000-8000-000000000001') as Record<string, { description?: string }>
    expect(tools.renderChart.description).toContain('one field of one result')
  })
})
