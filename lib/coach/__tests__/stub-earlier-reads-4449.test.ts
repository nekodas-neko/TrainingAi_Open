// #4449 item 2: a read from an earlier turn reaches the model as a one-line stub. Made-up data, a stub model,
// no real call. Fails on main: nothing was stubbed, so every earlier result went to the model whole.
import { describe, it, expect } from 'vitest'
import { convertToModelMessages, streamText, stepCountIs, tool, type UIMessage } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { stubEarlierReads, OMITTED_NOTE } from '../stub-earlier-reads'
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
    expect(sent).toContain('getRecoveryData: result omitted')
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

describe('only known read tools are stubbed, and the stub echoes no input (#4916, #4921)', () => {
  const withTool = (type: string, input: unknown): UIMessage[] => [
    { id: 'u1', role: 'user', parts: [text('first')] },
    { id: 'a1', role: 'assistant', parts: [{ type, toolCallId: 'x1', state: 'output-available', input, output: BODY(5) } as never] },
    { id: 'u2', role: 'user', parts: [text('second')] },
  ]
  it('leaves a tool name the app does not know whole', () => {
    const t = withTool('tool-someOtherTool', { a: 1 })
    const out = stubEarlierReads(t)
    expect(out).toEqual(t)
    expect(JSON.stringify(out)).toContain('made-up note 5-0')
  })
  it('lists exactly the read tools the route builds', async () => {
    const { KNOWN_READ_TOOLS } = await import('../stub-earlier-reads')
    const { buildChatTools } = await import('@/lib/ai-chat/tools')
    const { buildWidgetTools } = await import('../tools')
    const repo = {} as never
    const chat = Object.keys(buildChatTools(repo, 'u', 'Australia/Sydney', '2026-01-10'))
    const widgets = Object.keys(buildWidgetTools(repo, 'u'))
    for (const name of KNOWN_READ_TOOLS) expect([...chat, ...widgets], name).toContain(name)
    for (const name of chat) expect(KNOWN_READ_TOOLS, name).toContain(name)
  })
  // The other direction (#4926): a read added to buildWidgetTools would otherwise pass through whole and quietly
  // undo the prompt-size win. Every tool it builds is a known read (stubbed) or a widget (kept whole on purpose).
  it('lists every read tool buildWidgetTools builds, or the tool is a widget', async () => {
    const { KNOWN_READ_TOOLS } = await import('../stub-earlier-reads')
    const { isWidgetToolName } = await import('../widgets')
    const { buildWidgetTools } = await import('../tools')
    const widgets = Object.keys(buildWidgetTools({} as never, 'u'))
    expect(widgets.length).toBeGreaterThan(0)
    for (const name of widgets) expect(KNOWN_READ_TOOLS.includes(name) || isWidgetToolName(name), name).toBe(true)
  })
  it('carries the tool name and the note only, with no half of an emoji from a long input', () => {
    const input = { q: `${'a'.repeat(190)}😀` } // the cut at 200 characters fell inside the emoji's pair
    const out = JSON.stringify(stubEarlierReads(withTool('tool-getRecoveryData', input))[1])
    expect(out).toContain('getRecoveryData: result omitted')
    expect(out).not.toContain('aaaaaaaaaa"') // no echoed input
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    const parts = (stubEarlierReads(withTool('tool-getRecoveryData', input))[1].parts[0] as { output: { note: string } })
    expect(parts.output.note).toBe(`getRecoveryData: ${OMITTED_NOTE}`)
  })
})
