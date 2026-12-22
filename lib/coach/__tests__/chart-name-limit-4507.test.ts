// #4507 item 1. A title or series name over the cap is refused before any matching reads it, so a long one
// costs nothing. The checker is pure code: no model call is made. Made-up names and numbers.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { CHART_CHECK_NAME_MAX, CHART_TITLE_MAX, CHART_SERIES_NAME_MAX, ChartSchema } from '@trainingai/shared/coach/widgets'

const WEEKS = ['2026-11-02', '2026-11-09', '2026-11-16']
const rows = WEEKS.flatMap((date, i) => ['chest', 'back'].map((muscleName, j) => ({ date, muscleName, partial: false, daysWithData: 1, totalVolumeKg: 4100 + j * 1100 + i * 130 })))
const messages: ModelMessage[] = [
  { role: 'user', content: 'chart it' },
  { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'getTrendSeries', output: { type: 'json', value: { metric: 'training_volume', unit: 'kg', bucket: 'week', rows } } as ToolResultPart['output'] }] },
]
const data = WEEKS.map((_, i) => 4100 + i * 130)
const run = (title: string | undefined, label: string) =>
  checkChart({ kind: 'chart', chartType: 'line', labels: WEEKS, ...(title === undefined ? {} : { title }), datasets: [{ label, data }] }, messages)

describe('a chart name over the cap', () => {
  it('is refused in a sentence the model can act on, for the title', () => {
    const v = run('x'.repeat(CHART_CHECK_NAME_MAX + 1), 'Chest')
    expect(!v.ok && v.message).toMatch(/title is 121 characters long.*Shorten it to a few words and call again/)
  })
  it('is refused for a series name, naming where it starts', () => {
    const v = run(undefined, 'Chest volume '.repeat(10))
    expect(!v.ok && v.message).toMatch(/series name starting "Chest volume Chest v" is 130 characters long.*Shorten it and call again/)
  })
  it('is refused before any matching runs: 50,000 and 350,000 characters cost under 50 ms', () => {
    for (const long of ['x'.repeat(50000), 'Chest, '.repeat(50000)]) {
      for (const asTitle of [true, false]) {
        const started = performance.now()
        const v = asTitle ? run(long, 'Chest') : run(undefined, long)
        expect(v.ok).toBe(false)
        expect(performance.now() - started).toBeLessThan(50)
      }
    }
  })
  it('a name exactly at the checker bound is still read as before', () => {
    expect(run(`Chest volume${' '.repeat(CHART_CHECK_NAME_MAX - 12)}`, 'Chest').ok).toBe(true)
    expect(run('Chest volume', `Chest${' '.repeat(CHART_CHECK_NAME_MAX - 5)}`).ok).toBe(true)
  })
  it('the tool schema itself holds a title to 60 and a series name to 40', () => {
    const base = { kind: 'chart', chartType: 'line', labels: ['a', 'b'], datasets: [{ label: 'x', data: [1, 2] }] }
    expect(ChartSchema.safeParse({ ...base, title: 'x'.repeat(CHART_TITLE_MAX) }).success).toBe(true)
    expect(ChartSchema.safeParse({ ...base, title: 'x'.repeat(CHART_TITLE_MAX + 1) }).success).toBe(false)
    expect(ChartSchema.safeParse({ ...base, datasets: [{ label: 'x'.repeat(CHART_SERIES_NAME_MAX + 1), data: [1, 2] }] }).success).toBe(false)
  })
})
