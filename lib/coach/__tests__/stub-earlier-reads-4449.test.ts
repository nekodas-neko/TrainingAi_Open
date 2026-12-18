// #4449 item 2: a read from an earlier turn reaches the model as a one-line stub. Made-up data, a stub model,
// no real call. Fails on main: nothing was stubbed, so every earlier result went to the model whole.
import { describe, it, expect } from 'vitest'
import { convertToModelMessages, streamText, stepCountIs, tool, type UIMessage } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { stubEarlierReads } from '../stub-earlier-reads'
import { resolveDanglingWidgetCalls } from '../dangling-widgets'
import { checkChart } from '../chart-check'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const BODY = (n: number) => ({ rows: Array.from({ length: 40 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, weightKg: 70 + n + i / 10, note: `made-up note ${n}-${i}` })) })
const text = (t: string) => ({ type: 'text' as const, text: t })
const read = (n: number, state = 'output-available') => ({
  type: 'tool-getRecoveryData', toolCallId: `r${n}`, state, input: { fromDate: '2026-01-01', toDate: '2026-01-14' }, output: BODY(n),
}) as never
const widget = (n: number) => ({
  type: 'tool-renderChoiceList', toolCallId: `w${n}`, state: 'output-available', input: { kind: 'choice_list', prompt: 'Which?' }, output: { status: 'chose', id: 'abc', label: 'Pull A' },
}) as never
const thread = (): UIMessage[] => [
  { id: 'u1', role: 'user', parts: [text('first question')] },
  { id: 'a1', role: 'assistant', parts: [read(1), widget(1), text('answer one')] },
  { id: 'u2', role: 'user', parts: [text('second question')] },
  { id: 'a2', role: 'assistant', parts: [read(2), text('answer two')] },
  { id: 'u3', role: 'user', parts: [text('and the week before?')] },
]
const toModel = (m: UIMessage[]) => convertToModelMessages(resolveDanglingWidgetCalls(stubEarlierReads(m)))

describe('stubEarlierReads', () => {
  it('leaves no read result body from earlier turns in what the model is sent', async () => {
    const sent = JSON.stringify(await toModel(thread()))
    expect(sent).not.toContain('made-up note 1-0')
    expect(sent).not.toContain('made-up note 2-0')
    expect(sent).toContain('getRecoveryData(')
    expect(sent).toContain('result omitted from an earlier turn')
    expect(sent.length).toBeLessThan(JSON.stringify(await convertToModelMessages(thread())).length / 3)
  })

  it('keeps the current turn, widget results and the saved thread whole', async () => {
    const t = thread()
    t.push({ id: 'a3', role: 'assistant', parts: [read(3)] })
    const before = JSON.stringify(t)
    const sent = JSON.stringify(await toModel(t))
    expect(sent).toContain('made-up note 3-0') // after the last user message: whole
    expect(sent).toContain('"label":"Pull A"') // a widget's pick: whole
    expect(JSON.stringify(t)).toBe(before) // the input is not changed
  })

  it('does nothing to a first turn, and does not stub twice', () => {
    const one = thread().slice(0, 2)
    expect(stubEarlierReads(one)).toBe(one)
    const once = stubEarlierReads(thread())
    expect(JSON.stringify(stubEarlierReads(once))).toBe(JSON.stringify(once))
  })

  it('leaves an unanswered call alone (the dangling-widget close handles it)', () => {
    const t = thread(); (t[1].parts as unknown[])[0] = read(1, 'input-available')
    expect(JSON.stringify(stubEarlierReads(t)[1])).not.toContain('omitted')
  })
})

describe('a follow-up after the stubs (stub model)', () => {
  it('can read the tool again, and the stub tells it to', async () => {
    const seen: string[] = []
    let n = 0
    const model = new MockLanguageModelV3({
      doStream: async options => {
        seen.push(JSON.stringify(options.prompt))
        const step = n++ === 0
          ? [{ type: 'tool-call', toolCallId: 'again', toolName: 'getRecoveryData', input: JSON.stringify({ fromDate: '2025-12-18', toDate: '2025-12-31' }) },
             { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage }]
          : [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'ok' }, { type: 'text-end', id: 't' },
             { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }]
        return { stream: new ReadableStream({ start(c) { c.enqueue({ type: 'stream-start', warnings: [] }); for (const p of step) c.enqueue(p); c.close() } }) } as never
      },
    })
    let executed = 0
    const r = streamText({
      model, stopWhen: stepCountIs(4), messages: await toModel(thread()),
      tools: { getRecoveryData: tool({ description: 'read', inputSchema: z.object({ fromDate: z.string(), toDate: z.string() }), execute: async () => { executed++; return BODY(9) } }) },
    })
    for await (const _ of r.fullStream) { /* drain */ }
    expect(executed).toBe(1)
    expect(seen[0]).toContain('result omitted')
    expect(seen[0]).not.toContain('made-up note 2-0')
    expect(seen[1]).toContain('made-up note 9-0') // the fresh read is whole on the step after it
  })
})

describe('the chart check after the stubs', () => {
  const chart = { chartType: 'line' as const, labels: ['2026-01-01', '2026-01-02'], datasets: [{ label: 'Weight', data: [70, 70.1] }] }
  it('still refuses values that were only in an earlier turn, and says to read again', async () => {
    const msgs = await toModel(thread())
    const v = checkChart(chart as never, msgs)
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/Read the tool again this turn/)
  })
  it('refusing a worked-out number after the stubs still says never to chart a sum or average (review of #4914)', async () => {
    const derived = { chartType: 'bar' as const, labels: ['Average'], datasets: [{ label: 'Weight', data: [71.234] }] }
    const v = checkChart(derived as never, await toModel(thread()))
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/never a sum, average or percentage you worked out/)
  })
  it('accepts the same values once they are read this turn', async () => {
    const t = thread(); t.push({ id: 'a3', role: 'assistant', parts: [read(0)] })
    expect(checkChart(chart as never, await toModel(t)).ok).toBe(true)
  })
})
