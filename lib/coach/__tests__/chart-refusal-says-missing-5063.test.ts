// #5063 item 4. A refused chart often comes back smaller, and the chart ends the reply, so each refusal that
// leads there tells the model to say what is left out. No model call is made. Made-up numbers.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'

const rows = ['2026-12-01', '2026-12-08', '2026-12-15'].map((date, i) => ({ date, weightKg: 60 + i }))
const messages: ModelMessage[] = [
  { role: 'user', content: 'chart it' },
  { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'getTrendSeries', output: { type: 'json', value: { rows } } as ToolResultPart['output'] }] },
]
const refusal = (labels: string[], data: number[]) => {
  const v = checkChart({ kind: 'chart', chartType: 'line', labels, datasets: [{ label: 'Weight (kg)', data }] }, messages)
  return v.ok ? '' : v.message
}

describe('a refusal that leads to a smaller chart', () => {
  it('asks for what is missing to be said: labels that do not match', () => {
    const message = refusal(['2026-11-01', '2026-11-08', '2026-11-15'], [60, 61, 62])
    expect(message).toMatch(/^The labels do not match/)
    expect(message).toMatch(/say in your sentence what is missing/)
  })

  it('asks for it too when the values are not one field in order', () => {
    const message = refusal(rows.map(r => r.date), [62, 60, 61])
    expect(message).toMatch(/^These values are not one field/)
    expect(message).toMatch(/say in your sentence what is missing/)
  })
})
