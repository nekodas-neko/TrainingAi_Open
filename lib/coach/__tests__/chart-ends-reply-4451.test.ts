// #4451. The sentence comes first and the chart ends the reply: two model calls, not three. The model is
// a stub and the phone's side is the real SDK Chat: zero real model calls. Made-up figures only.
import { describe, it, expect, vi } from 'vitest'
import { convertToModelMessages, streamText, tool, lastAssistantMessageIsCompleteWithToolCalls, DefaultChatTransport } from 'ai'
import { Chat } from '@ai-sdk/react'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { buildWidgetTools } from '../tools'
import { coachStepOverride, coachStopWhen, coachUiStream, guardWritingStep } from '../step-limit'
import { refusedChartsThisTurn } from '../chart-check'
import { buildCoachSystemPrompt } from '../system-prompt'
import { COACH_SCOPES } from '../scopes'
import type { WorkoutRepository } from '@/lib/data/repository'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
type Item = { text: string } | { tool: string; input: unknown }

function stubModel(script: Item[][], seen: { calls: number }) {
  return new MockLanguageModelV3({
    doStream: async () => {
      const step = script[seen.calls++] ?? [{ text: 'Unscripted.' }]
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            step.forEach((item, i) => {
              if ('text' in item) {
                c.enqueue({ type: 'text-start', id: `t${i}` })
                c.enqueue({ type: 'text-delta', id: `t${i}`, delta: item.text })
                c.enqueue({ type: 'text-end', id: `t${i}` })
              } else {
                c.enqueue({ type: 'tool-call', toolCallId: `call-${seen.calls}-${i}`, toolName: item.tool, input: JSON.stringify(item.input) })
              }
            })
            const reason = step.some(i => 'tool' in i) ? 'tool-calls' : 'stop'
            c.enqueue({ type: 'finish', finishReason: { unified: reason, raw: reason }, usage })
            c.close()
          },
        }),
      } as never
    },
  })
}

const read: Item = { tool: 'getWeights', input: {} }
const rows = [{ date: '2026-12-01', weightKg: 70.6 }, { date: '2026-12-02', weightKg: 70.2 }]
const chartOf = (data: number[]): Item => ({
  tool: 'renderChart',
  input: { kind: 'chart', chartType: 'line', title: 'Weight', labels: ['1 Dec', '2 Dec'], datasets: [{ label: 'Weight', data }] },
})
const chart = chartOf([70.6, 70.2])
const badChart = chartOf([11.1, 22.2])
const choice: Item = { tool: 'renderChoiceList', input: { kind: 'choice_list', prompt: 'Pick one', options: [{ id: 'a', title: 'A' }] } }

/** One question, answered by the route's own loop and stream, read by the SDK's Chat with the old resend rule. */
async function ask(script: Item[][]) {
  const seen = { calls: 0, requests: 0 }
  const server = async () => {
    seen.requests++
    if (seen.requests > 3) throw new Error('resent without end')
    const tools = guardWritingStep({
      getWeights: tool({ description: 'weights', inputSchema: z.object({}), execute: async () => ({ bodyMetrics: rows }) }),
      ...buildWidgetTools({} as unknown as WorkoutRepository, 'u1'),
    })
    const result = streamText({
      model: stubModel(script, seen), tools, messages: [{ role: "user", content: "show my weight" }], stopWhen: coachStopWhen,
      prepareStep: ({ stepNumber, messages }) => coachStepOverride(stepNumber, 'sys', refusedChartsThisTurn(messages)) as never,
    })
    const stream = coachUiStream(result as never, () => 'An error occurred.')
    return new Response(stream.pipeThrough(new TransformStream<unknown, string>({ transform: (c, k) => k.enqueue(`data: ${JSON.stringify(c)}\n\n`) })).pipeThrough(new TextEncoderStream()), {
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
    })
  }
  const chat = new Chat({
    transport: new DefaultChatTransport({ api: 'http://x/api/coach', fetch: server as never }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
  })
  await chat.sendMessage({ text: 'show my weight' })
  await new Promise(r => setTimeout(r, 50))
  const reply = chat.messages.at(-1)!
  /** What is on screen, top to bottom. */
  const shown = reply.parts.flatMap(p => {
    if (p.type === 'text') return [`text: ${p.text}`]
    if (p.type === 'tool-renderChart') return p.state === 'output-available' ? ['chart'] : []
    if (p.type === 'tool-renderChoiceList') return ['choice list']
    return []
  })
  return { calls: seen.calls, requests: seen.requests, shown, chat }
}

describe('a chart reply', () => {
  it('takes two model calls when the sentence comes with the chart, and the chart ends it', async () => {
    const r = await ask([[read], [{ text: 'Here is your weight.' }, chart]])
    expect(r.calls).toBe(2)
    expect(r.shown).toEqual(['text: Here is your weight.', 'chart'])
  })

  it('is not resent by an app that resends finished tool calls, and sends the model nothing extra later', async () => {
    const r = await ask([[read], [{ text: 'Here is your weight.' }, chart]])
    expect(r.requests).toBe(1)
    expect(lastAssistantMessageIsCompleteWithToolCalls({ messages: r.chat.messages })).toBe(false)
    const model = await convertToModelMessages(r.chat.messages)
    expect(model.map(m => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool'])
    expect(model.every(m => m.content.length > 0)).toBe(true)
  })

  it('gets one more call for the sentence when the chart came without one', async () => {
    const r = await ask([[read], [chart], [{ text: 'Your weight this week.' }]])
    expect(r.calls).toBe(3)
    expect(r.shown).toEqual(['chart', 'text: Your weight this week.'])
  })

  it('does not count a sentence written before the data was read', async () => {
    const r = await ask([[{ text: 'Let me look.' }, read], [chart], [{ text: 'Down a little.' }]])
    expect(r.calls).toBe(3)
    expect(r.shown).toEqual(['text: Let me look.', 'chart', 'text: Down a little.'])
  })

  it('does not count a preamble written with a read and a chart tried too early', async () => {
    const r = await ask([[{ text: 'Let me look.' }, read, badChart], [chart], [{ text: 'Down a little.' }]])
    expect(r.calls).toBe(3)
    expect(r.shown.at(-1)).toBe('text: Down a little.')
  })

  it('ends on the sentence when the model writes it after the chart in the same step', async () => {
    const r = await ask([[read], [chart, { text: 'Down a little.' }]])
    expect(r.calls).toBe(2)
    expect(r.requests).toBe(1)
    expect(r.shown).toEqual(['chart', 'text: Down a little.'])
  })

  it('still gives a refused chart its extra try, and the sentence written with the first counts', async () => {
    const r = await ask([[read], [{ text: 'Here is your weight.' }, badChart], [chart]])
    expect(r.calls).toBe(3)
    expect(r.shown).toEqual(['text: Here is your weight.', 'chart'])
  })

  it('answers in words after two refused charts', async () => {
    const r = await ask([[read], [{ text: 'Here it is.' }, badChart], [badChart], [{ text: 'It is down a little.' }]])
    expect(r.calls).toBe(4)
    expect(r.shown).toEqual(['text: Here it is.', 'text: It is down a little.'])
  })

  it('goes on when the same step still has a read to answer from', async () => {
    const r = await ask([[read], [{ text: 'Here is your weight.' }, chart, read], [{ text: 'And the rest.' }]])
    expect(r.calls).toBe(3)
  })

  it('leaves a choice list beside the chart waiting, in the same order', async () => {
    const r = await ask([[read], [{ text: 'Here is your weight. Pick one.' }, chart, choice]])
    expect(r.calls).toBe(2)
    expect(r.shown).toEqual(['text: Here is your weight. Pick one.', 'chart', 'choice list'])
    const last = r.chat.messages.at(-1)!
    expect(last.parts.at(-1)).toMatchObject({ type: 'tool-renderChoiceList', state: 'input-available' })
  })
})

describe('two charts', () => {
  it('are both drawn when sent in the sentence\'s turn, in two model calls', async () => {
    const r = await ask([[read], [{ text: 'Down a little.' }, chart, chart]])
    expect(r.calls).toBe(2)
    expect(r.shown).toEqual(['text: Down a little.', 'chart', 'chart'])
  })
})

describe('what the model is told', () => {
  it('asks for a sentence that says something, and for both charts in its turn', () => {
    const prompt = buildCoachSystemPrompt(COACH_SCOPES.general)
    expect(prompt).toContain('saying what the data shows, not only that you')
    expect(prompt).toContain('two charts go in that same turn, after the sentence')
    const description = (buildWidgetTools({} as never, 'u1') as Record<string, { description?: string }>).renderChart.description
    expect(description).toContain('saying what the data shows (not "Let me draw that")')
    expect(description).toContain('call both charts in that turn')
  })

  it('asks for the sentence before the chart', () => {
    const prompt = buildCoachSystemPrompt(COACH_SCOPES.general)
    expect(prompt).toContain('the chart ends your reply')
    expect(prompt).not.toContain('write a sentence after it')
    const description = (buildWidgetTools({} as never, 'u1') as Record<string, { description?: string }>).renderChart.description
    expect(description).toContain('the chart ends the reply')
    expect(description).not.toContain('keep talking straight after it')
  })
})
