// #4412 item 2, fix round on PR #4442. A period word in a title or series name must agree with the
// trend result's bucket; "Weekly volume" is not a name for another tool's monthly figures; a chart of
// two muscles is refused in words about muscles. The model is a stub: no model call is made. Made-up numbers.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { fieldNames } from '../chart-field-names'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const result = (tool: string, value: unknown) => ({ type: 'tool-result' as const, toolCallId: `c-${tool}`, toolName: tool, output: { type: 'json', value } as ToolResultPart['output'] })
const turn = (tool: string, value: unknown): ModelMessage[] => [{ role: 'user', content: 'chart it' }, { role: 'tool', content: [result(tool, value)] }]
const chart = (labels: string[], series: Array<[string, number[]]>, title?: string, chartType: 'line' | 'bar' = 'line') =>
  ({ kind: 'chart' as const, chartType, labels, ...(title ? { title } : {}), datasets: series.map(([label, data]) => ({ label, data })) })

type Bucket = 'day' | 'week' | 'month'
const STEP: Record<Bucket, number> = { day: 1, week: 7, month: 31 }
const rowsFor = (bucket: Bucket, field: string, base: number) => Array.from({ length: 4 }, (_, i) => {
  const date = bucket === 'month' ? `2026-0${i + 6}-01` : shiftDateStr('2026-11-02', i * STEP[bucket])
  return { date, ...(bucket === 'month' ? { period: date.slice(0, 7) } : {}), partial: false, daysWithData: 5, [field]: Number((base + i * 1.3).toFixed(1)) }
})
const trend = (bucket: Bucket, field: string, base = 71.3) => ({ metric: 'x', unit: 'u', bucket, rows: rowsFor(bucket, field, base) })
const labelsOf = (v: ReturnType<typeof trend>) => v.rows.map(r => r.date)
const dataOf = (v: ReturnType<typeof trend>, field: string) => v.rows.map(r => (r as Record<string, unknown>)[field] as number)

describe('a period word must match the trend result\'s bucket', () => {
  it('refuses the four wrong-period names the review found, and accepts the right one', () => {
    const steps = trend('day', 'totalSteps', 5200.3)
    const weightDay = trend('day', 'avgWeightKg')
    const weightMonth = trend('month', 'avgWeightKg')
    const weightWeek = trend('week', 'avgWeightKg')
    const wrong = [
      checkChart(chart(labelsOf(steps), [['Weekly steps', dataOf(steps, 'totalSteps')]]), turn('getTrendSeries', steps)),
      checkChart(chart(labelsOf(weightDay), [['Weekly average weight', dataOf(weightDay, 'avgWeightKg')]]), turn('getTrendSeries', weightDay)),
      checkChart(chart(labelsOf(weightMonth), [['Weekly average weight', dataOf(weightMonth, 'avgWeightKg')]]), turn('getTrendSeries', weightMonth)),
      checkChart(chart(labelsOf(weightWeek), [['Average weight', dataOf(weightWeek, 'avgWeightKg')]], 'Monthly average weight'), turn('getTrendSeries', weightWeek)),
    ]
    for (const v of wrong) {
      expect(v.ok).toBe(false)
      expect(!v.ok && v.message).toMatch(/says (daily|weekly|monthly), but these rows are (daily|weekly|monthly)/)
    }
    expect(checkChart(chart(labelsOf(weightWeek), [['Weekly average weight', dataOf(weightWeek, 'avgWeightKg')]], 'Weight, week by week'), turn('getTrendSeries', weightWeek)).ok).toBe(true)
  })

  it('catches the other ways of saying a period', () => {
    const w = trend('week', 'avgWeightKg')
    const t = (title: string) => checkChart(chart(labelsOf(w), [['Average weight', dataOf(w, 'avgWeightKg')]], title), turn('getTrendSeries', w)).ok
    for (const bad of ['Weight by month', 'Weight each month', 'Month by month weight', 'Month-by-month weight', 'Weight per-month']) expect(t(bad), bad).toBe(false)
    for (const good of ['Weight per week', 'Weight by week', 'Weekly weight', 'Week-by-week weight', 'Average daily weight, by week', 'Weight over the last month']) expect(t(good), good).toBe(true)
  })

  // A week's or month's mean of daily readings is still a per-day figure, so a day word is true of it.
  it('takes a day word over a week or month of a mean, in the name and in the title', () => {
    for (const bucket of ['week', 'month'] as Bucket[]) {
      for (const [field, names] of [
        ['avgWeightKg', ['Average daily weight', 'Daily weight', 'Weight per day']],
        ['avgSleepHours', ['Average daily sleep', 'Average sleep per day']],
        ['avgProteinG', ['Average daily protein', 'Daily protein', 'Protein (g per day)', 'Average protein per day']],
      ] as Array<[string, string[]]>) {
        const v = trend(bucket, field)
        for (const name of names) {
          expect(checkChart(chart(labelsOf(v), [[name, dataOf(v, field)]]), turn('getTrendSeries', v)).ok, `${bucket} ${name}`).toBe(true)
          expect(checkChart(chart(labelsOf(v), [[fieldNames(field)[0], dataOf(v, field)]], name), turn('getTrendSeries', v)).ok, `${bucket} title ${name}`).toBe(true)
        }
        // The other period is still a fault for a mean.
        const other = bucket === 'week' ? 'Monthly' : 'Weekly'
        expect(checkChart(chart(labelsOf(v), [[`${other} ${fieldNames(field)[0]}`, dataOf(v, field)]]), turn('getTrendSeries', v)).ok, `${bucket} ${other}`).toBe(false)
      }
    }
  })

  it('a total is not a per-day figure: a day word over its week or month rows is refused, hyphenated or not', () => {
    for (const bucket of ['week', 'month'] as Bucket[]) {
      for (const [field, base] of [['totalSteps', 41000.3], ['totalEatenKcal', 15200.3], ['totalVolumeKg', 21000.3]] as Array<[string, number]>) {
        const v = trend(bucket, field, base)
        const plain = fieldNames(field)[0]
        for (const name of [`Average daily ${plain}`, `${plain} per day`, `Day-by-day ${plain}`, `${plain} per-day`]) {
          expect(checkChart(chart(labelsOf(v), [[name, dataOf(v, field)]]), turn('getTrendSeries', v)).ok, `${bucket} ${name}`).toBe(false)
          expect(checkChart(chart(labelsOf(v), [[plain, dataOf(v, field)]], name), turn('getTrendSeries', v)).ok, `${bucket} title ${name}`).toBe(false)
        }
      }
    }
  })

  it('a title over a mean and a total together is held to the total\'s rule', () => {
    const weights = [71.3, 72.6, 73.9, 75.2]
    const rows = rowsFor('week', 'totalSteps', 41000.3).map((r, i) => ({ ...r, avgWeightKg: weights[i] }))
    const v = { metric: 'x', unit: 'u', bucket: 'week', rows }
    const both = (title: string) => checkChart(chart(rows.map(r => r.date), [['Average weight', weights], ['Steps', dataOf({ ...v, bucket: 'week' as Bucket }, 'totalSteps')]], title), turn('getTrendSeries', v)).ok
    expect(both('Weight and steps by week')).toBe(true)
    expect(both('Weight and steps per day')).toBe(false)
  })

  // Every name a field can be called, with and without the period word of every bucket the metric allows.
  const FIELDS: Array<{ field: string; buckets: Bucket[] }> = [
    ...['avgWeightKg', 'avgSleepHours', 'avgHrvMs', 'avgRestingHrBpm', 'avgReadiness', 'totalVolumeKg', 'totalSteps', 'totalEatenKcal', 'avgProteinG', 'proteinSharePct']
      .map(field => ({ field, buckets: ['day', 'week', 'month'] as Bucket[] })),
    { field: 'burnedKcal', buckets: ['day'] }, { field: 'eatenKcal', buckets: ['day'] },
  ]
  const WORD: Record<Bucket, string> = { day: 'daily', week: 'weekly', month: 'monthly' }
  const SAYS = /\b(daily|weekly|monthly)\b/

  it('every name of every field passes in every bucket it allows, and never over the wrong one', () => {
    let right = 0, refusedRight = 0, wrongPassed = 0
    for (const { field, buckets } of FIELDS) {
      const names = fieldNames(field)
      expect(names.length, field).toBeGreaterThan(0)
      for (const bucket of buckets) {
        const v = trend(bucket, field)
        const run = (name: string, title?: string) => checkChart(chart(labelsOf(v), [[name, dataOf(v, field)]], title), turn('getTrendSeries', v)).ok
        for (const name of names) {
          const said = SAYS.exec(name)?.[1]
          const variants = [name, ...(said ? [] : [`${WORD[bucket]} ${name}`, `${name} per ${bucket}`])]
          for (const text of variants) {
            if (said && said !== WORD[bucket]) continue // a name that says another period is tested below
            right++
            if (!run(text)) { refusedRight++; throw new Error(`refused a correct chart: ${field} ${bucket} "${text}"`) }
          }
          // A day word over a week or month of a mean is true (tested above), so it is not a wrong period here.
          const mean = /^avg[A-Z]/.test(field)
          for (const other of buckets.length === 1 ? [] : (['day', 'week', 'month'] as Bucket[]).filter(b => b !== bucket && !(mean && b === 'day'))) {
            if (!said) { if (run(`${WORD[other]} ${name}`)) wrongPassed++ }
            else if (said === WORD[other] && run(name)) wrongPassed++
          }
        }
      }
    }
    expect(right).toBeGreaterThan(100)
    expect(refusedRight).toBe(0)
    expect(wrongPassed).toBe(0)
  })
})

describe('"Weekly volume" is not a name for another tool\'s monthly figures', () => {
  const progress = { period: 'month', current: { sessionCount: 11, totalVolumeKg: 41000 }, past: { sessionCount: 9, totalVolumeKg: 35000 } }
  const bar = (name: string) => checkChart(chart(['Last month', 'This month'], [[name, [35000, 41000]]], undefined, 'bar'), turn('getProgressVsPast', progress)).ok
  it('is refused over getProgressVsPast as on main; "Training volume" may pass', () => {
    expect(bar('Weekly volume')).toBe(false)
    expect(bar('Training volume')).toBe(true)
    expect(bar('Volume')).toBe(true)
  })
})

describe('two muscles in one chart', () => {
  const rows = ['2026-11-02', '2026-11-09', '2026-11-16'].flatMap((date, i) => [
    { date, muscleName: 'chest', partial: false, daysWithData: 1, totalVolumeKg: 4100 + i * 130 },
    { date, muscleName: 'back', partial: false, daysWithData: 1, totalVolumeKg: 5200 + i * 170 },
  ])
  const value = { metric: 'training_volume', unit: 'kg', bucket: 'week', rows }
  // #5063: the aligned case (one result, the same field, the same dates) is shown now. What the refusal
  // guarded stays: rows on different dates, and rows from two reads.
  it('is shown when both are one field of one result under the same dates', () => {
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    const v = checkChart(chart(labels, [['Chest', [4100, 4230, 4360]], ['Back', [5200, 5370, 5540]]]), turn('getTrendSeries', value))
    expect(v.ok).toBe(true)
  })
  it('is refused when their dates differ, and the message says muscles, not exercises', () => {
    const shifted = { ...value, rows: rows.map(r => (r.muscleName === 'back' ? { ...r, date: shiftDateStr(r.date, 3) } : r)) }
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    const v = checkChart(chart(labels, [['Chest', [4100, 4230, 4360]], ['Back', [5200, 5370, 5540]]]), turn('getTrendSeries', shifted))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/different muscles \((back|chest)/)
    expect(!v.ok && v.message).toMatch(/say in your sentence what is missing/)
    expect(!v.ok && v.message).not.toMatch(/exercises/)
  })
  it('is refused when each muscle is from its own read', () => {
    const only = (m: string) => ({ ...value, rows: rows.filter(r => r.muscleName === m) })
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    const messages: ModelMessage[] = [{ role: 'user', content: 'chart it' }, { role: 'tool', content: [result('getTrendSeries', only('chest')), result('getTrendSeries', only('back'))] }]
    expect(checkChart(chart(labels, [['Chest', [4100, 4230, 4360]], ['Back', [5200, 5370, 5540]]]), messages).ok).toBe(false)
  })
  it('one muscle alone passes', () => {
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    expect(checkChart(chart(labels, [['Chest volume', [4100, 4230, 4360]]]), turn('getTrendSeries', value)).ok).toBe(true)
  })
})
