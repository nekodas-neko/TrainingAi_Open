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
      checkChart(chart([n, n, n]), turn(result('getRecoveryData', { bodyMetrics: weightsRead.bodyMetrics.map(m => ({ date: m.date, weightKg: src })) }))).ok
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
      output: { status: 'shown', checked: true, source: 'From your recovery data: weight, 26 Nov to 8 Dec', unit: 'kg' },
    })
  })

  it('leaves the range off when labels are not dates, and the unit off when the source has none', () => {
    const steps = result('getRecoveryData', { bodyMetrics: [{ name: 'Mon', steps: 5120 }, { name: 'Tue', steps: 6033 }] })
    const v = checkChart(chart([5120, 6033], ['Mon', 'Tue']), turn(steps))
    expect(v).toEqual({ ok: true, output: { status: 'shown', checked: true, source: 'From your recovery data: steps' } })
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
    expect(v.ok && v.output.source).toBe('From your recovery data: weight, 26 Nov to 8 Dec')
  })
})

// ---- review round 1, item 1: a refused chart cannot loop, and no tool runs on the writing-only step ----
import { COACH_LOOP_STEPS, COACH_MAX_STEPS, coachStepOverride, coachStopWhen, guardWritingStep } from '../step-limit'
import { refusedChartsThisTurn } from '../chart-check'

async function runLoop(model: MockLanguageModelV3, executed: string[]) {
  const tools = guardWritingStep({
    getWeights: tool({ description: 'weights', inputSchema: z.object({}), execute: async () => { executed.push('getWeights'); return weightsRead } }),
    ...buildWidgetTools({} as unknown as WorkoutRepository, 'u1'),
  })
  const r = streamText({
    model, tools, messages: [{ role: 'user', content: 'show my weight' }], stopWhen: coachStopWhen,
    prepareStep: ({ stepNumber, messages }) => coachStepOverride(stepNumber, 'sys', refusedChartsThisTurn(messages)) as never,
  })
  const parts: Array<{ type: string; [k: string]: unknown }> = []
  for await (const p of r.fullStream) parts.push(p as never)
  return parts
}

describe('a model that keeps charting bad values (stubbed)', () => {
  it('gets two refusals, then no third chart check and a clean stop', async () => {
    const model = stubModel([{ toolName: 'renderChart', input: chart([1.1, 2.2, 3.3]) }])
    const parts = await runLoop(model, [])
    const errors = parts.filter(p => p.type === 'tool-error').map(p => String((p.error as Error).message))
    expect(errors.filter(m => m.includes('These values are not in any result you read'))).toHaveLength(2)
    expect(errors.filter(m => m.startsWith('No more charts'))).toHaveLength(1)
    expect(model.doStreamCalls.length).toBe(3) // far fewer than the 7 it made before
    expect(parts.some(p => p.type === 'tool-result' && p.toolName === 'renderChart')).toBe(false)
  })

  it('withholds the chart and forces words after the second refusal', () => {
    const refusal = { type: 'tool-result' as const, toolCallId: 'x', toolName: 'renderChart', output: { type: 'error-text', value: 'no' } as ToolResultPart['output'] }
    const msgs: ModelMessage[] = [{ role: 'user', content: 'q' }, { role: 'tool', content: [refusal, { ...refusal, toolCallId: 'y' }] }]
    expect(refusedChartsThisTurn(msgs)).toBe(2)
    expect(coachStepOverride(2, 'sys', 2)).toMatchObject({ activeTools: [], toolChoice: 'none' })
    expect(coachStepOverride(2, 'sys', 1)).toEqual({ experimental_context: { step: 2 } })
  })
})

describe('the writing-only step runs no tool', () => {
  it('refuses a read the model calls on step 7 without executing it', async () => {
    const executed: string[] = []
    const reads = Array.from({ length: COACH_MAX_STEPS }, () => ({ toolName: 'getWeights', input: {} }))
    const model = stubModel([...reads, { toolName: 'getWeights', input: {} }, { text: 'never reached' }])
    const parts = await runLoop(model, executed)
    expect(executed).toHaveLength(COACH_MAX_STEPS) // steps 1-6 ran; the seventh did not
    const last = parts.filter(p => p.type === 'tool-error').at(-1)
    expect(String((last!.error as Error).message)).toMatch(/^This is the writing step/)
    expect(model.doStreamCalls.length).toBe(COACH_LOOP_STEPS)
  })
})

// ---- review round 1, items 2 and 3, and the small ones ----
describe('numbers in the title and the series names', () => {
  const titled = (title: string | undefined, label = 'Weight') => ({
    ...chart([71.4, 70.9, 70.6]), ...(title ? { title } : {}), datasets: [{ label, data: [71.4, 70.9, 70.6] }],
  })

  it('refuses a number in the title that no result has, and names it', () => {
    const v = checkChart(titled('Weight fell 4.2 kg in 2 weeks'), turn(weights))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toContain('4.2')
  })

  it('accepts a number in the title that is in the data, and a title or series name with no number', () => {
    expect(checkChart(titled('Weight, now 70.6 kg'), turn(weights)).ok).toBe(true)
    expect(checkChart(titled('Weight over time', 'Body weight'), turn(weights)).ok).toBe(true)
    expect(checkChart(titled(undefined), turn(weights)).ok).toBe(true)
  })

  it('accepts a number that is written in the labels, and refuses one in a series name', () => {
    const c = chart([71.4, 70.9, 70.6], ['Week 1', 'Week 2', 'Week 3'])
    const weeks = result('getRecoveryData', { bodyMetrics: ['Week 1', 'Week 2', 'Week 3'].map((name, i) => ({ name, weightKg: [71.43, 70.9, 70.62][i] })) })
    expect(checkChart({ ...c, title: 'Weeks 1 to 3' }, turn(weeks)).ok).toBe(true)
    expect(checkChart({ ...c, datasets: [{ label: 'Weight (7 day avg)', data: [71.4, 70.9, 70.6] }] }, turn(weeks)).ok).toBe(false)
  })
})

describe('the source line', () => {
  it('credits each value to its first match, not to every tool that has the number', () => {
    const records = result('getPersonalRecords', { records: [{ estimated1RM: 71.4 }] })
    const v = checkChart(chart([71.4, 70.9, 70.6]), turn(records, weights))
    expect(v.ok && v.output.source).toBe('From your recovery data: weight, 26 Nov to 8 Dec')
  })

  it('refuses dates the rows do not have, so no range is ever printed from the labels', () => {
    const v = checkChart(chart([71.4, 70.9, 70.6], ['2020-01-01', '2020-01-02', '2020-01-03']), turn(weights))
    expect(v.ok).toBe(false)
  })

  it('gives the program and swap tools plain words, not "your data"', () => {
    // `position` is the one numeric field `getProgramStructure` returns (#4412: a field with no plain name prints none).
    const rows = [3, 4, 5].map((position, i) => ({ name: ['A', 'B', 'C'][i], position }))
    const v = checkChart(chart([3, 4, 5], ['A', 'B', 'C']), turn(result('getProgramStructure', { sessions: rows })))
    expect(v.ok && v.output.source).toBe('From your program: position')
    const w = checkChart(chart([3, 4, 5], ['A', 'B', 'C']), turn(result('findSwapCandidates', { candidates: rows })))
    expect(w.ok && w.output.source).toBe('From your exercise options: position')
  })

  it('reads °C only from a temperature key, not any key ending in C', () => {
    const t = checkChart(chart([0.4, 0.5, 0.6]), turn(result('getRecoveryData', { a: [{ date: '2026-11-26', tempDeviationC: 0.4 }, { date: '2026-12-03', tempDeviationC: 0.5 }, { date: '2026-12-08', tempDeviationC: 0.6 }] })))
    expect(t.ok && t.output.unit).toBe('°C')
    const o = checkChart(chart([4, 5, 6]), turn(result('getRecoveryData', { a: [{ date: '2026-11-26', readinessC: 4 }, { date: '2026-12-03', readinessC: 5 }, { date: '2026-12-08', readinessC: 6 }] })))
    expect(o.ok && o.output.unit).toBeUndefined()
  })
})

// ---- review round 2, item 2: an ordinary title is not a claim ----
describe('titles and series names that carry an ordinary number', () => {
  const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(25 + i > 30 ? 25 + i - 30 : 25 + i).padStart(2, '0')}`)
  const fourteen = result('getRecoveryData', {
    bodyMetrics: days.map((d, i) => ({ date: d, weightKg: 71 + i / 10 })),
  })
  const values = days.map((_, i) => 71 + i / 10)
  const sevenDays = days.slice(0, 7)
  const sevenValues = values.slice(0, 7)
  const threeValues = values.slice(0, 3)
  // Rows read by name, for the charts whose labels are names and not dates.
  const named = result('getRecoveryData', {
    lifts: ['Week 49', 'Week 50', 'Week 51', 'Squat', 'Bench', 'Deadlift'].map((name, i) => ({ name, weightKg: values[i % 3] })),
  })
  const mk = (title: string, seriesLabel = 'Weight', labels = sevenDays, data = sevenValues) => ({
    kind: 'chart' as const, chartType: 'line' as const, labels, title, datasets: [{ label: seriesLabel, data }],
  })

  it.each([
    ['Last 7 days', 'the number of labels', mk('Last 7 days')],
    ['Week 49', 'a number written in a label', mk('Week 49', 'Weight', ['Week 49', 'Week 50', 'Week 51'], threeValues)],
    ['Top 3 lifts', 'the number of labels', mk('Top 3 lifts', 'Weight', ['Squat', 'Bench', 'Deadlift'], threeValues)],
    ['5×5 squat', 'a token, not a number', mk('5×5 squat')],
    ['5x5 squat', 'a token, not a number', mk('5x5 squat')],
    ['26 Nov to 8 Dec', 'a date written with a month', mk('26 Nov to 8 Dec')],
    ['Estimated 1RM', 'digits inside a word', mk('Estimated 1RM')],
    ['Q4 progress', 'digits inside a word', mk('Q4 progress')],
    ['VO2 max (series)', 'digits inside a word', mk('Weight', 'VO2 max')],
    ['Set 1 (series)', 'a series position', mk('Weight', 'Set 1')],
    ['Weight 14 days', 'the length of a series', mk('Weight over 14 days', 'Weight', days, values)],
    ['Weight, now 71.6 kg', 'a result number', mk('Weight, now 71.6 kg')],
  ])('passes "%s" (%s)', (_title, _why, chartArgs) => {
    expect(checkChart(chartArgs, turn(fourteen, named)).ok).toBe(true)
  })

  it.each([
    ['Weight fell 4.2 kg in 2 weeks', mk('Weight fell 4.2 kg in 2 weeks')],
    ['80% of goal', mk('80% of goal')],
    ['Weight (9 day avg) (series)', mk('Weight', 'Weight (9 day avg)')],
  ])('still refuses "%s"', (_title, chartArgs) => {
    const v = checkChart(chartArgs, turn(fourteen))
    expect(v.ok).toBe(false)
  })

  it('names the numbers it refused', () => {
    const v = checkChart(mk('Weight fell 4.2 kg in 2 weeks'), turn(fourteen))
    expect(!v.ok && v.message).toMatch(/4\.2/)
    expect(!v.ok && v.message).toMatch(/\b2\b/)
  })
})

// ---- review round 3: a number with its unit glued on is still a claim ----
describe('a number glued to its unit, a sign, a decimal and a series place', () => {
  // Labels with no digits in them, so nothing passes by matching a date.
  const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const values = week.map((_, i) => 71 + i / 10)
  const read = result('getRecoveryData', { bodyMetrics: values.map((weightKg, i) => ({ name: week[i], weightKg })) })
  const mk = (title: string, series: string[] = ['Weight']) => ({
    kind: 'chart' as const, chartType: 'line' as const, labels: week, title,
    datasets: series.map(label => ({ label, data: values })),
  })

  it.each([
    'Weight fell 5kg', 'Lost 12kg', 'Weight dropped 9kg', '2kg down', 'Down 2kg', '−2kg', '-2kg',
    'Gained 3lb', 'Down 12lbs', 'Lost 2kg in 3wk', 'In 2wks', 'Weight fell 4.2kg', 'Up 80%',
    '7.0 days', '-7 days', '−7 this week', 'Lost 1,500 g',
  ])('refuses the title "%s"', title => {
    expect(checkChart(mk(title), turn(read)).ok).toBe(false)
  })

  it('names the whole number it refused, not a piece of it', () => {
    const v = checkChart(mk('Weight fell 4.2kg'), turn(read))
    expect(!v.ok && v.message).toMatch(/4\.2/)
  })

  it.each([
    'Last 7 days', 'Weight, now 71.6kg', 'Estimated 1RM', 'VO2 max', 'Q4 progress', '5x5 squat', '5×5 squat', 'W49',
  ])('passes the title "%s"', title => {
    expect(checkChart(mk(title), turn(read)).ok).toBe(true)
  })

  it('lets a series carry only its own place', () => {
    expect(checkChart(mk('Weight', ['Set 1', 'Set 2']), turn(read)).ok).toBe(true)
    expect(checkChart(mk('Weight', ['Set 2', 'Set 1']), turn(read)).ok).toBe(false)
    expect(checkChart(mk('Weight', ['Set 2']), turn(read)).ok).toBe(false)
    expect(checkChart(mk('Weight', ['Day 5', 'Top 3']), turn(read)).ok).toBe(false)
  })
})
