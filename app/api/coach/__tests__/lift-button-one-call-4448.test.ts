// #4448 — a lift button's Coach turn reaches proposeChange in one model call. The model is a stub
// (MockLanguageModelV3) that does what the prompt tells it to: zero real model calls, no key read.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { streamText } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'

const USER_ID = '00000000-0000-4000-8000-000000444811'
const EX = '00000000-0000-4000-8000-000000444812'

const h = vi.hoisted(() => ({
  modelCalls: 0,
  reads: 0,
  steps: [] as string[],
  system: '',
}))
const resolveCoachContext = vi.hoisted(() => vi.fn())

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER_ID, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ listInjuries: async () => [] }) }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
vi.mock('@/lib/coach/context', async (orig) => {
  const real = await orig<typeof import('@/lib/coach/context')>()
  return {
    ...real,
    resolveCoachContext,
    // The tool's read, counted. It returns a lift with a stored preference.
    readExerciseContext: async () => {
      h.reads++
      return {
        sessionExerciseId: EX, exerciseName: 'Row', sessionId: 's', sessionName: 'Upper', role: 'secondary',
        phaseMode: 'manual', storedPlan: null, recentLogs: [], notes: [],
        preference: { repRange: '8-12', restSec: null, nextLoadStep: 'heavier', setsDelta: null },
      }
    },
  }
})
vi.mock('@ai-sdk/google', () => ({ google: { tools: { googleSearch: () => ({}) } } }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedStreamText: (_meta: unknown, args: Parameters<typeof streamText>[0]) => {
    h.system = String(args.system)
    return streamText({ ...args, model: stubModel(), maxRetries: 0 } as never)
  },
}))

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
/** Follows the button's instruction as written: reads the lift first only when the prompt says to. */
function stubModel() {
  return new MockLanguageModelV3({
    doStream: async (opts: { prompt: { role: string }[] }) => {
      h.modelCalls++
      const hasToolResult = opts.prompt.some(m => m.role === 'tool')
      const button = h.system.split('## The button the user tapped')[1] ?? ''
      const readsFirst = /getExerciseContext/.test(button) && !hasToolResult
      const call = readsFirst
        ? { toolName: 'getExerciseContext', input: { sessionExerciseId: EX } }
        : {
            toolName: 'proposeChange',
            input: {
              kind: 'change_preview', title: 'Lighter',
              patch: { domain: 'lift_preference', targetId: EX, changes: [{ id: 'c1', field: 'nextLoadStep', from: 'heavier', to: 'lighter' }] },
            },
          }
      h.steps.push(call.toolName)
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            c.enqueue({ type: 'tool-call', toolCallId: `call-${h.modelCalls}`, toolName: call.toolName, input: JSON.stringify(call.input) })
            c.enqueue({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage })
            c.close()
          },
        }),
      } as never
    },
  })
}

async function post(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/coach/route')
  const res = await POST(new Request('http://localhost/api/coach', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'This lift feels too heavy.' }] }], ...body }),
  }))
  await res.text() // drain the stream so every step has run
  return res
}

beforeEach(() => {
  h.modelCalls = 0; h.reads = 0; h.steps = []; h.system = ''
  resolveCoachContext.mockReset()
  resolveCoachContext.mockResolvedValue({
    ok: true,
    block: '## Where the user opened you\n- Stored preference (the `from` of a lift_preference change): repRange "8-12", restSec null, nextLoadStep "heavier", setsDelta null.',
  })
})

describe('a lift button\'s turn (#4448)', () => {
  it('reaches proposeChange in one model call, with no second read of the lift', async () => {
    const res = await post({
      context: { origin: 'exercise', sessionExerciseId: EX }, patchDomains: ['lift_preference'], intent: 'lift_too_heavy',
    })
    expect(res.status).toBe(200)
    expect(h.steps).toEqual(['proposeChange'])
    expect(h.modelCalls).toBe(1)
    expect(h.reads).toBe(0)
  })

  it('asks the context for the preference only on a lift button\'s turn with lift cards offered', async () => {
    for (const intent of ['lift_too_heavy', 'lift_too_light', 'lift_more_reps']) {
      resolveCoachContext.mockClear()
      await post({ context: { origin: 'exercise', sessionExerciseId: EX }, patchDomains: ['lift_preference'], intent })
      expect(resolveCoachContext.mock.calls[0][5], intent).toEqual({ training: true, preference: true })
    }
    resolveCoachContext.mockClear()
    await post({ context: { origin: 'exercise', sessionExerciseId: EX } })
    expect(resolveCoachContext.mock.calls[0][5]).toEqual({ training: true })
  })

  // A free question opened from a lift, and the "Why this weight?" button, are not told to read the
  // preference, so they do not pay for its read and their prompt is as it was.
  it('leaves a free question and the other lift buttons as they were', async () => {
    for (const intent of [undefined, 'lift_why_weight']) {
      resolveCoachContext.mockClear()
      await post({ context: { origin: 'exercise', sessionExerciseId: EX }, patchDomains: ['lift_preference'], ...(intent ? { intent } : {}) })
      expect(resolveCoachContext.mock.calls[0][5], String(intent)).toEqual({ training: true })
    }
  })
})
