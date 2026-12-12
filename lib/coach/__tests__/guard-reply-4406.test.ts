// #4406 round 2, item 1. A reply that stops on a guard ends in the server's own sentence, so an app that
// has not been updated yet (it resends on `lastAssistantMessageIsCompleteWithToolCalls`) has nothing to
// resend for. The old phone's rule runs on the real SDK Chat; the model is a stub: zero real model calls.
import { describe, it, expect, vi } from 'vitest'
import { streamText, tool, lastAssistantMessageIsCompleteWithToolCalls, DefaultChatTransport } from 'ai'
import { Chat } from '@ai-sdk/react'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { buildWidgetTools } from '../tools'
import {
  CHART_LIMIT_ERROR, COACH_MAX_STEPS, GUARD_REPLY_TEXT, WRITING_STEP_ERROR,
  coachStepOverride, coachStopWhen, coachUiStream, guardWritingStep, isGuardError,
} from '../step-limit'
import { refusedChartsThisTurn } from '../chart-check'
import type { WorkoutRepository } from '@/lib/data/repository'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
type Call = { toolName: string; input: unknown }
function stubModel(calls: Call[]) {
  let n = 0
  return new MockLanguageModelV3({
    doStream: async () => {
      const step = calls[Math.min(n++, calls.length - 1)]
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            c.enqueue({ type: 'tool-call', toolCallId: `call-${n}-${Math.random()}`, toolName: step.toolName, input: JSON.stringify(step.input) })
            c.enqueue({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage })
            c.close()
          },
        }),
      } as never
    },
  })
}

const badChart = { kind: 'chart', chartType: 'line', labels: ['a', 'b'], datasets: [{ label: 'Weight', data: [1.1, 2.2] }] }
const read = { toolName: 'getWeights', input: {} }

/** The server, as the route builds it, with a stub model: one POST answered with a UI message stream. */
function serverFor(calls: Call[], requests: { n: number }) {
  return async (_url: unknown, _init?: unknown) => {
    requests.n++
    if (requests.n > 8) throw new Error('resent without end') // the old phone's loop, cut at the same cap as the repro
    const tools = guardWritingStep({
      getWeights: tool({ description: 'weights', inputSchema: z.object({}), execute: async () => ({ bodyMetrics: [{ date: '2026-12-01', weightKg: 70.6 }] }) }),
      ...buildWidgetTools({} as unknown as WorkoutRepository, 'u1'),
    })
    const result = streamText({
      model: stubModel(calls), tools, messages: [{ role: 'user', content: 'show my weight' }], stopWhen: coachStopWhen,
      prepareStep: ({ stepNumber, messages }) => coachStepOverride(stepNumber, 'sys', refusedChartsThisTurn(messages)) as never,
    })
    const stream = coachUiStream(result as never, () => 'An error occurred.')
    return new Response(stream.pipeThrough(new TransformStream<unknown, string>({ transform: (c, k) => k.enqueue(`data: ${JSON.stringify(c)}\n\n`) })).pipeThrough(new TextEncoderStream()), {
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
    })
  }
}

// Each way the loop can stop on a guard.
const WAYS: Array<[string, Call[]]> = [
  ['two refused charts, then a third chart', [{ toolName: 'renderChart', input: badChart }]],
  ['a read tool on the writing-only step', [...Array.from({ length: COACH_MAX_STEPS }, () => read), read]],
  ['a read, then charts refused twice and a third', [read, { toolName: 'renderChart', input: badChart }]],
]

describe('a reply that stops on a guard, seen by the old phone\'s resend rule', () => {
  for (const [name, calls] of WAYS) {
    it(`sends exactly one request: ${name}`, async () => {
      const requests = { n: 0 }
      const chat = new Chat({
        transport: new DefaultChatTransport({ api: 'http://x/api/coach', fetch: serverFor(calls, requests) as never }),
        sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
      })
      await chat.sendMessage({ text: 'show my weight' })
      await new Promise(r => setTimeout(r, 50))
      expect(requests.n).toBe(1)
      const last = chat.messages.at(-1)!
      const lastStep = last.parts.slice(last.parts.map(p => p.type).lastIndexOf('step-start') + 1)
      expect(lastStep.at(-1)).toMatchObject({ type: 'text', text: GUARD_REPLY_TEXT })
      expect(lastAssistantMessageIsCompleteWithToolCalls({ messages: chat.messages })).toBe(false)
    })
  }
})

describe('the guard errors', () => {
  it('are recognised from the two messages the guards throw', () => {
    expect(isGuardError(new Error(`${CHART_LIMIT_ERROR} Answer in words.`))).toBe(true)
    expect(isGuardError(new Error(`${WRITING_STEP_ERROR}`))).toBe(true)
    expect(isGuardError(new Error('These values are not in any result you read'))).toBe(false)
    expect(isGuardError('boom')).toBe(false)
  })

  it('keep a normal reply untouched', async () => {
    const chunks: Array<{ type: string }> = []
    const result = { toUIMessageStream: () => new ReadableStream({ start(c) { c.enqueue({ type: 'start' }); c.enqueue({ type: 'finish' }); c.close() } }) }
    for await (const c of coachUiStream(result as never, () => 'x') as unknown as AsyncIterable<{ type: string }>) chunks.push(c)
    expect(chunks.map(c => c.type)).toEqual(['start', 'finish'])
  })
})
