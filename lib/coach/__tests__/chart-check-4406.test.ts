// #4406. A Coach chart shows only numbers a tool returned in the same turn.
// The model is a stub here (MockLanguageModelV3): zero real model calls, no key read.
import { describe, it, expect, vi } from 'vitest'
import { streamText, stepCountIs, tool, type ModelMessage, type ToolResultPart } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { checkChart } from '../chart-check'
import { buildWidgetTools } from '../tools'
import type { WorkoutRepository } from '@/lib/data/repository'

const result = (toolName: string, value: unknown) => ({
  type: 'tool-result' as const, toolCallId: `c-${toolName}`, toolName,
  output: { type: 'json', value } as ToolResultPart['output'],
})
const turn = (...results: ReturnType<typeof result>[]): ModelMessage[] => [
  { role: 'user', content: 'show my weight' },
  { role: 'tool', content: results },
]
const chart = (data: number[], labels = ['2026-11-26', '2026-12-03', '2026-12-08'], extra = {}) => ({
  kind: 'chart' as const, chartType: 'line' as const, labels, datasets: [{ label: 'Weight', data, ...extra }],
})
const weightsRead = {
  bodyMetrics: [
    { date: '2026-11-26', weightKg: 71.43 },
    { date: '2026-12-03', weightKg: 70.9 },
    { date: '2026-12-08', weightKg: 70.62 },
  ],
}
const weights = result('getRecoveryData', weightsRead)

describe('checkChart', () => {
  it('draws a chart whose values are all in a result of the turn, at the chart\'s own precision', () => {
    const v = checkChart(chart([71.4, 70.9, 70.6]), turn(weights))
    expect(v.ok).toBe(true)
  })

  it('refuses a value no result has, and names it', () => {
    const v = checkChart(chart([71.4, 69.2, 70.6]), turn(weights))
    expect(v).toMatchObject({ ok: false })
    expect(!v.ok && v.message).toContain('These values are not in any result you read: 69.2')
  })

  it('compares at the precision the chart gives: 82.4 matches 82.43, 82 does not match 83.4', () => {
    const one = (n: number, src: number) =>
      checkChart(chart([n, n, n]), turn(result('getRecoveryData', { bodyMetrics: [{ weightKg: src }] }))).ok
    expect(one(82.4, 82.43)).toBe(true)
    expect(one(82, 83.4)).toBe(false)
  })

  it('refuses a derived value the model worked out itself', () => {
    const avg = (71.43 + 70.9 + 70.62) / 3 // 70.98, in no result
    const v = checkChart(chart([71.43, 70.9, Number(avg.toFixed(2))]), turn(weights))
    expect(v.ok).toBe(false)
  })

  it('refuses when a series does not have one value per label', () => {
    const v = checkChart(chart([71.4, 70.9]), turn(weights))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/3 labels but "Weight" has 2 values/)
  })

  it('does not count a number read in an earlier turn, a chart result, or a web search', () => {
    const earlier: ModelMessage[] = [
      { role: 'user', content: 'weight?' },
      { role: 'tool', content: [weights] },
      { role: 'user', content: 'chart it' },
    ]
    expect(checkChart(chart([71.4, 70.9, 70.6]), earlier).ok).toBe(false)
    const notData = turn(result('google_search', { weightKg: 71.43 }), result('renderChart', { weightKg: 70.9, kg: 70.62 }))
    expect(checkChart(chart([71.4, 70.9, 70.6]), notData).ok).toBe(false)
  })

  it('carries a plain-words source with the date range and the unit', () => {
    const v = checkChart(chart([71.4, 70.9, 70.6]), turn(weights))
    expect(v).toEqual({
      ok: true,
      output: { status: 'shown', checked: true, source: 'From your recovery data, 26 Nov to 8 Dec', unit: 'kg' },
    })
  })

  it('leaves the range off when labels are not dates, and the unit off when the source has none', () => {
    const steps = result('getRecoveryData', { bodyMetrics: [{ steps: 5120 }, { steps: 6033 }] })
    const v = checkChart(chart([5120, 6033], ['Mon', 'Tue']), turn(steps))
    expect(v).toEqual({ ok: true, output: { status: 'shown', checked: true, source: 'From your recovery data' } })
  })
})

// The same check, run by the real SDK loop with a stubbed model: this is what proves `execute`
// is handed the read results of the turn that is still running.
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
function stubModel(calls: Array<{ toolName: string; input: unknown } | { text: string }>) {
  let n = 0
  return new MockLanguageModelV3({
    doStream: async () => {
      const step = calls[Math.min(n++, calls.length - 1)]
      const parts =
        'text' in step
          ? [
              { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: step.text }, { type: 'text-end', id: 't' },
              { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
            ]
          : [
              { type: 'tool-call', toolCallId: `call-${n}`, toolName: step.toolName, input: JSON.stringify(step.input) },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage },
            ]
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            for (const p of parts) c.enqueue(p)
            c.close()
          },
        }),
      } as never
    },
  })
}

async function run(model: MockLanguageModelV3) {
  const tools = {
    getWeights: tool({ description: 'weights', inputSchema: z.object({}), execute: async () => weightsRead }),
    ...buildWidgetTools({} as unknown as WorkoutRepository, 'u1'),
  }
  const r = streamText({ model, tools, messages: [{ role: 'user', content: 'show my weight' }], stopWhen: stepCountIs(5) })
  const parts: Array<{ type: string; [k: string]: unknown }> = []
  for await (const p of r.fullStream) parts.push(p as never)
  return parts
}

describe('renderChart in the SDK loop (stubbed model)', () => {
  it('refuses a chart the model wrote without reading, so no result is drawn', async () => {
    const parts = await run(stubModel([
      { toolName: 'renderChart', input: chart([71.4, 70.9, 70.6]) },
      { text: 'I could not draw that.' },
    ]))
    const err = parts.find(p => p.type === 'tool-error')
    expect(err).toBeTruthy()
    expect(String((err!.error as Error).message)).toContain('These values are not in any result you read')
    expect(parts.some(p => p.type === 'tool-result' && p.toolName === 'renderChart')).toBe(false)
  })

  it('draws a chart after the read tool in the same turn, with the server\'s mark', async () => {
    const parts = await run(stubModel([
      { toolName: 'getWeights', input: {} },
      { toolName: 'renderChart', input: chart([71.4, 70.9, 70.6]) },
      { text: 'Your weight eased down.' },
    ]))
    const shown = parts.find(p => p.type === 'tool-result' && p.toolName === 'renderChart')
    expect(shown?.output).toMatchObject({ status: 'shown', checked: true, unit: 'kg' })
  })
})

describe('date labels', () => {
  it('reads a range from slash dates as well as dash dates', () => {
    const v = checkChart(chart([71.4, 70.9, 70.6], ['2026/11/26', '2026/12/03', '2026/12/08']), turn(weights))
    expect(v.ok && v.output.source).toBe('From your recovery data, 26 Nov to 8 Dec')
  })
})
