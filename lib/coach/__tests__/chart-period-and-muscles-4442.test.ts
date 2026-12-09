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
    for (const bad of ['Weight per day', 'Weight by month', 'Daily weight', 'Weight each month', 'Month by month weight']) expect(t(bad), bad).toBe(false)
    for (const good of ['Weight per week', 'Weight by week', 'Weekly weight', 'Average daily weight, by week', 'Weight over the last month']) expect(t(good), good).toBe(true)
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
          for (const other of buckets.length === 1 ? [] : (['day', 'week', 'month'] as Bucket[]).filter(b => b !== bucket)) {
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
  it('is still refused, and the message says muscles, not exercises', () => {
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    const v = checkChart(chart(labels, [['Chest', [4100, 4230, 4360]], ['Back', [5200, 5370, 5540]]]), turn('getTrendSeries', value))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/different muscles \((back|chest)/)
    expect(!v.ok && v.message).not.toMatch(/exercises/)
  })
  it('one muscle alone passes', () => {
    const labels = ['2026-11-02', '2026-11-09', '2026-11-16']
    expect(checkChart(chart(labels, [['Chest volume', [4100, 4230, 4360]]]), turn('getTrendSeries', value)).ok).toBe(true)
  })
})
