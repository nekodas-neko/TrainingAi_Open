// #4412 item 2. A chart of the trend tool's rows passes the chart check with a true source line, and its
// dishonest twins (values moved one week, a mean the model typed itself) are refused. The model is a stub:
// zero real model calls, no key read. Made-up numbers.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { streamText, stepCountIs, type ModelMessage, type ToolResultPart } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
const balances = new Map<string, { intakeKcal: number; expenditureKcal: number }>()
vi.mock('@/lib/health/energy-balance-service', async orig => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async (_r: unknown, _u: string, _tz: string, date: string) => ({ date, balance: balances.get(date) ?? null }),
}))

import { checkChart, refusedChartsThisTurn } from '../chart-check'
import { readLabel, dateParts, labelNamesDay } from '../chart-labels'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '../tools'
import { COACH_SCOPES, coachScope, pickTools } from '../scopes'
import fixture from './fixtures-trend-series-4412.json'

const TZ = 'Australia/Brisbane'
const TODAY = '2026-12-09'
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(from, i))
const noon = (day: string) => new Date(dateStrMidnightInTz(day, TZ).getTime() + 12 * 3_600_000)

const repo = {
  listBodyMetrics: async () => days('2026-11-09', 31).map((date, i) => ({ date, weightKg: Number((80 - 0.17 * i).toFixed(2)) })),
  listActivityLogs: async () => [],
  getWorkoutSessionsFrom: async () => [
    ...days('2026-11-09', 28).filter((_, i) => i % 3 === 0).map((d, i) => ({ startedAt: noon(d), exercises: [{ volume: 3000 + i * 410.5 }, { volume: 1200 }] })),
  ],
  listFoodLogsSummary: async () => [],
  listMealLoggingStatusesRange: async () => [],
  listPlanMealAnswersRange: async () => [],
} as unknown as WorkoutRepository

type Out = Record<string, unknown> & { rows: Array<Record<string, number | string | boolean | null>> }
const tools = buildChatTools(repo, 'u1', TZ, TODAY)
const call = async (i: Record<string, unknown>) =>
  await tools.getTrendSeries.execute!({ days: null, fromDate: null, toDate: null, byMuscle: null, ...i } as never, { toolCallId: 't', messages: [] }) as unknown as Out

const result = (value: unknown) => ({ type: 'tool-result' as const, toolCallId: 'c-1', toolName: 'getTrendSeries', output: { type: 'json', value } as ToolResultPart['output'] })
const turn = (value: unknown): ModelMessage[] => [{ role: 'user', content: 'chart it' }, { role: 'tool', content: [result(value)] }]
const chart = (labels: string[], ...series: Array<[string, number[]]>) =>
  ({ kind: 'chart' as const, chartType: 'line' as const, labels, datasets: series.map(([label, data]) => ({ label, data })) })
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const valued = (out: Out, field: string) => out.rows.filter(r => r[field] != null)

describe('a weekly average of weight', () => {
  let out: Out
  beforeEach(async () => { out = await call({ metric: 'weight', bucket: 'week', fromDate: '2026-11-09' }) })

  it('charts one field of the rows under their own dates, with a source line that says weekly and average', async () => {
    const rows = valued(out, 'avgWeightKg')
    const v = checkChart(chart(rows.map(r => r.date as string), ['Weekly average weight', rows.map(r => r.avgWeightKg as number)]), turn(out))
    expect(v).toEqual({ ok: true, output: { status: 'shown', checked: true, source: `From your weekly figures: average weight, ${short('2026-11-09')} to ${short('2026-12-07')}`, unit: 'kg' } })
  })

  it('takes "Week of 9 Nov" and "w/c 9 Nov" for a week row, and nothing looser', () => {
    const rows = valued(out, 'avgWeightKg')
    const data = rows.map(r => r.avgWeightKg as number)
    const labelled = (f: (d: string) => string) => checkChart(chart(rows.map(r => f(r.date as string)), ['Weight', data]), turn(out)).ok
    expect(labelled(d => `Week of ${short(d)}`)).toBe(true)
    expect(labelled(d => `w/c ${short(d)}`)).toBe(true)
    expect(labelled(d => `W/C ${short(d)}`)).toBe(true)
    expect(labelled(d => short(d))).toBe(true)
    // a day a week later, a week number, a bare "week", a weekday, a range, or a prefix we do not read
    expect(labelled(d => `Week of ${short(shiftDateStr(d, 1))}`)).toBe(false)
    expect(labelled(() => 'Week 1')).toBe(false)
    expect(labelled(d => `Week ${short(d)}`)).toBe(false)
    expect(labelled(d => `wk of ${short(d)}`)).toBe(false)
    expect(labelled(d => `Week of Mon ${short(d)}`)).toBe(false)
    expect(labelled(d => `Week of ${short(d)} to ${short(d)}`)).toBe(false)
    expect(labelled(d => `Week of ${d.slice(8)}`)).toBe(false)
  })

  it('"Week of" names a day only for a week row: a day row is refused with it', async () => {
    const dayOut = await call({ metric: 'weight', bucket: 'day', days: 3 })
    const rows = dayOut.rows
    expect(checkChart(chart(rows.map(r => `Week of ${short(r.date as string)}`), ['Weight', rows.map(r => r.avgWeightKg as number)]), turn(dayOut)).ok).toBe(false)
    expect(checkChart(chart(rows.map(r => short(r.date as string)), ['Weight', rows.map(r => r.avgWeightKg as number)]), turn(dayOut)).ok).toBe(true)
    // the reader itself: only a day and a month follow the prefix
    expect(readLabel('Week of 3 Nov')).toMatchObject({ kind: 'words', day: 3, month: 10, weekOf: true })
    expect(readLabel('week of')).toEqual({ kind: 'none' })
    expect(labelNamesDay(readLabel('Week of 3 Nov'), dateParts('2026-11-03')!, false)).toBe(false)
    expect(labelNamesDay(readLabel('Week of 3 Nov'), dateParts('2026-11-03')!, true)).toBe(true)
  })

  it('refuses real values under the wrong weeks (every value moved one week on)', () => {
    const rows = valued(out, 'avgWeightKg')
    const labels = rows.map(r => r.date as string)
    const shifted = [...rows.slice(1).map(r => r.avgWeightKg as number), rows[0].avgWeightKg as number]
    expect(checkChart(chart(labels, ['Weight', shifted]), turn(out)).ok).toBe(false)
    expect(checkChart(chart(labels.slice(1).concat('2026-12-14'), ['Weight', rows.map(r => r.avgWeightKg as number)]), turn(out)).ok).toBe(false)
  })

  it('refuses a mean the model worked out itself, though both weeks it came from were read', () => {
    const [a, b] = valued(out, 'avgWeightKg').slice(0, 2).map(r => r.avgWeightKg as number)
    const typed = Number(((a + b) / 2).toFixed(1))
    const v = checkChart(chart(['2026-11-09', '2026-11-16'], ['Weight', [a, typed]]), turn(out))
    expect(v.ok).toBe(false)
  })
})

describe('a weekly volume total', () => {
  it('charts totalVolumeKg by week; the same numbers a week late are refused', async () => {
    const out = await call({ metric: 'training_volume', bucket: 'week', fromDate: '2026-11-09' })
    const rows = valued(out, 'totalVolumeKg')
    expect(rows.length).toBeGreaterThanOrEqual(3)
    const labels = rows.map(r => short(r.date as string))
    const v = checkChart(chart(labels, ['Weekly volume', rows.map(r => r.totalVolumeKg as number)]), turn(out))
    expect(v.ok && v.output.source).toBe(`From your weekly figures: total volume, ${short(rows[0].date as string)} to ${short(rows[rows.length - 1].date as string)}`)
    expect(v.ok && v.output.unit).toBe('kg')
    const late = labels.map((_, i) => short(rows[Math.min(i + 1, rows.length - 1)].date as string))
    expect(checkChart(chart(late, ['Weekly volume', rows.map(r => r.totalVolumeKg as number)]), turn(out)).ok).toBe(false)
    const total = rows.reduce((s, r) => s + (r.totalVolumeKg as number), 0)
    expect(checkChart(chart(['All weeks'], ['Volume', [total]]), turn(out)).ok).toBe(false)
  })
})

describe('a week of calories eaten against burned', () => {
  it('charts the two fields as two series of the same rows; a swapped pair is refused', async () => {
    for (const [i, d] of days('2026-12-03', 7).entries()) balances.set(d, { intakeKcal: 1900 + i * 55, expenditureKcal: 2450 + i * 12 })
    const out = await call({ metric: 'eaten_vs_burned', bucket: 'day', fromDate: '2026-12-03', toDate: '2026-12-09' })
    const dates = out.rows.map(r => r.date as string)
    const eaten = out.rows.map(r => r.eatenKcal as number), burned = out.rows.map(r => r.burnedKcal as number)
    const v = checkChart(chart(dates.map(short), ['Eaten', eaten], ['Burned', burned]), turn(out))
    expect(v).toEqual({ ok: true, output: { status: 'shown', checked: true, source: `From your daily figures: eaten and burned, ${short(dates[0])} to ${short(dates[6])}`, unit: 'kcal' } })
    expect(checkChart(chart(dates.map(short), ['Eaten', burned], ['Burned', eaten]), turn(out)).ok).toBe(false)
    // one series of the net, worked out by the model, is not a field of the rows
    expect(checkChart(chart(dates.map(short), ['Net', eaten.map((e, i) => e - burned[i])]), turn(out)).ok).toBe(false)
  })
})

describe('a month row and a share of calories', () => {
  it('a monthly series may be labelled by its month', async () => {
    const out = await call({ metric: 'weight', bucket: 'month', days: 39 })
    const rows = valued(out, 'avgWeightKg')
    const v = checkChart(chart(['Nov', 'Dec'], ['Weight', rows.map(r => r.avgWeightKg as number)]), turn(out))
    expect(v.ok && v.output.source).toBe('From your monthly figures: average weight, Nov 2026 to Dec 2026')
  })
})

// ---- the real SDK loop, stubbed model: read the tool, chart what it returned ----
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
function stubModel(steps: Array<{ toolName: string; input: unknown } | { text: string }>) {
  let n = 0
  return new MockLanguageModelV3({
    doStream: async () => {
      const step = steps[Math.min(n++, steps.length - 1)]
      const parts = 'text' in step
        ? [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: step.text }, { type: 'text-end', id: 't' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }]
        : [{ type: 'tool-call', toolCallId: `call-${n}`, toolName: step.toolName, input: JSON.stringify(step.input) }, { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage }]
      return { stream: new ReadableStream({ start(c) { c.enqueue({ type: 'stream-start', warnings: [] }); for (const p of parts) c.enqueue(p); c.close() } }) } as never
    },
  })
}
async function loop(model: MockLanguageModelV3) {
  const scope = COACH_SCOPES.general
  const all = { ...pickTools(buildChatTools(repo, 'u1', TZ, TODAY, scope.trendMetrics), scope.readTools), ...buildWidgetTools(repo, 'u1', scope, TZ) }
  const r = streamText({ model, tools: all as never, messages: [{ role: 'user', content: 'chart my weekly weight' }], stopWhen: stepCountIs(5) as never })
  const parts: Array<{ type: string; [k: string]: unknown }> = []
  for await (const p of r.fullStream) parts.push(p as never)
  return parts
}

describe('the loop, with a stub model', () => {
  const read = { toolName: 'getTrendSeries', input: { metric: 'weight', bucket: 'week', days: null, fromDate: '2026-11-09', toDate: null, byMuscle: null } }
  const truth = async () => valued(await call({ metric: 'weight', bucket: 'week', fromDate: '2026-11-09' }), 'avgWeightKg')

  it('read the tool, chart one field: drawn, with the server\'s source line', async () => {
    const rows = await truth()
    const parts = await loop(stubModel([read, { toolName: 'renderChart', input: chart(rows.map(r => r.date as string), ['Weight', rows.map(r => r.avgWeightKg as number)]) }, { text: 'It is falling.' }]))
    const shown = parts.find(p => p.type === 'tool-result' && p.toolName === 'renderChart')
    expect(shown?.output).toMatchObject({ status: 'shown', checked: true, unit: 'kg', source: expect.stringMatching(/^From your weekly figures: average weight, /) })
  })

  it('the same chart with a mean the model typed is refused, so nothing is drawn', async () => {
    const rows = await truth()
    const data = rows.map(r => r.avgWeightKg as number)
    data[1] = Number(((data[0] + data[1]) / 2).toFixed(1))
    const parts = await loop(stubModel([read, { toolName: 'renderChart', input: chart(rows.map(r => r.date as string), ['Weight', data]) }, { text: 'Sorry.' }]))
    expect(parts.some(p => p.type === 'tool-result' && p.toolName === 'renderChart')).toBe(false)
    expect(parts.find(p => p.type === 'tool-error' && /not in any result|not one field/.test(String((p.error as Error).message)))).toBeTruthy()
  })

  it('a week of values moved one week is refused', async () => {
    const rows = await truth()
    const parts = await loop(stubModel([read, { toolName: 'renderChart', input: chart(rows.map(r => r.date as string).slice(1), ['Weight', rows.slice(0, -1).map(r => r.avgWeightKg as number)]) }, { text: 'Sorry.' }]))
    expect(parts.some(p => p.type === 'tool-result' && p.toolName === 'renderChart')).toBe(false)
    expect(parts.some(p => p.type === 'tool-error')).toBe(true)
  })

  it('counts a refused chart in the loop guard as before', () => {
    expect(refusedChartsThisTurn([])).toBe(0)
  })
})

// ---- scopes and the prompt's size ----
const json = (scopeId: 'general' | 'nutrition', withTool: boolean) => {
  const scope = coachScope(scopeId)
  const read = pickTools(buildChatTools({} as never, 'u1', TZ, TODAY, scope.trendMetrics), scope.readTools) as Record<string, { description?: string; inputSchema: z.ZodType }>
  const names = Object.keys(read).filter(n => withTool || n !== 'getTrendSeries')
  return Object.fromEntries(names.map(n => [n, { description: read[n].description ?? null, inputSchema: z.toJSONSchema(read[n].inputSchema) }]))
}

describe('scopes', () => {
  it('the general conversation reads every metric; the nutrition one only food, by a narrower enum', () => {
    const general = json('general', true).getTrendSeries.inputSchema as unknown as { properties: { metric: { enum: string[] } } }
    const nutrition = json('nutrition', true).getTrendSeries.inputSchema as unknown as { properties: { metric: { enum: string[] } } }
    expect(general.properties.metric.enum).toHaveLength(12)
    expect(nutrition.properties.metric.enum).toEqual(['calories_eaten', 'calories_burned', 'eaten_vs_burned', 'protein', 'protein_share'])
  })

  it('the tool JSON is pinned, so a change to what the model is sent is a decision', () => {
    expect(JSON.parse(JSON.stringify({ general: json('general', true).getTrendSeries, nutrition: json('nutrition', true).getTrendSeries }))).toEqual(fixture)
  })

  it('what the tool adds to every Coach call is small (characters, both scopes)', () => {
    const grew = (s: 'general' | 'nutrition') => JSON.stringify(json(s, true)).length - JSON.stringify(json(s, false)).length
    expect(grew('general')).toBeLessThan(1700)
    expect(grew('nutrition')).toBeLessThan(1600)
  })
})
