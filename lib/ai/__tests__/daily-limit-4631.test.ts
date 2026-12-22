// #4631 — at most 400 model requests a day for one account, and one alert to the owner at 200.
// The counting tests run against a real Postgres (skipped without DATABASE_URL). No request leaves
// the machine: the model is a stub.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { APICallError, NoObjectGeneratedError, simulateReadableStream, stepCountIs, tool } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { todayInTz } from '@trainingai/shared/date-utils'
import { AI_DAILY_LIMIT_MESSAGE, aiPausedMessage, aiPausedMessageFromError } from '@trainingai/shared/ai-paused-notice'

const h = vi.hoisted(() => ({
  calls: [] as { userId?: string | null; outcome?: string }[],
  errors: [] as { userId: string | null; message: string; url: string | null }[],
  streamRequests: 0,
  step: null as null | (() => Promise<unknown>),
  generate: null as null | (() => Promise<unknown>),
  errorStoreFails: 0,
}))
vi.mock('@/lib/data', () => {
  const repo = {
    insertAiCallLog: async (row: { userId: string | null; outcome: string }) => { h.calls.push(row) },
    insertErrorEvent: async (row: { userId: string | null; message: string; url: string | null }) => {
      if (h.errorStoreFails > 0) { h.errorStoreFails--; throw new Error('not stored') }
      h.errors.push(row)
    },
    listInjuries: async () => [],
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '46310000-0000-4000-8000-000000000001', timezone: 'Pacific/Kiritimati' } }) }))
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(() => new MockLanguageModelV3({
    doGenerate: async () => h.generate!() as never,
    doStream: async () => {
      h.streamRequests++
      if (h.step) return h.step() as never
      throw new Error('the model must not be reached at the limit')
    },
  }), { tools: { googleSearch: () => ({ type: 'provider', id: 'google.google_search', args: {} }) } }),
}))

const USER = '46310000-0000-4000-8000-000000000001'
const OWNER = '46310000-0000-4000-8000-0000000000ff'
const TZ = 'Pacific/Kiritimati'
const canRun = !!process.env.DATABASE_URL

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
const apiError = (statusCode: number) =>
  new APICallError({ message: 'refused', url: 'https://example.test', requestBodyValues: {}, statusCode, isRetryable: statusCode >= 500 })

async function limiter() { return import('../daily-limit') }
async function instrument() { return import('../instrument') }
const flush = async () => {
  const { flushPendingReports } = await import('@/lib/observability')
  await new Promise(r => setTimeout(r, 30))
  await flushPendingReports()
}

describe.skipIf(!canRun)('the daily limit on model calls (#4631)', () => {
  let pool: import('pg').Pool
  const key = (day = todayInTz(TZ)) => `ai-day:${USER}:${day}`
  const stored = async () => Number((await pool.query('SELECT count FROM rate_limits WHERE key = $1', [key()])).rows[0]?.count ?? 0)
  const setCount = (n: number) => pool.query(
    `INSERT INTO rate_limits (key, count, window_start) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET count = $2`, [key(), n])
  const clean = () => pool.query(`DELETE FROM rate_limits WHERE key LIKE $1`, [`%${USER}%`])

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    await (await import('@/lib/data/postgres/client')).ensureSchema()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3)
       ON CONFLICT (id) DO UPDATE SET timezone = $3`, [USER, `t4631-${USER}@example.com`, TZ])
  }, 60_000)
  beforeEach(async () => {
    await clean()
    ;(await limiter()).resetAiDailyLimitForTests()
    h.calls.length = 0
    h.errors.length = 0
    h.streamRequests = 0
    h.step = null
    h.generate = null
    h.errorStoreFails = 0
    vi.stubEnv('CLAUDE_RO_OWNER_USER_ID', OWNER)
  })
  afterEach(() => { vi.unstubAllEnvs() })
  afterAll(async () => {
    await clean()
    await pool.query('DELETE FROM users WHERE id = $1', [USER])
  })

  it('allows the 400th call, refuses the 401st before the model, and leaves no call row or error for it', async () => {
    const { loggedGenerateObject } = await instrument()
    await setCount(399)
    const model = vi.fn(async () => ({ usage }))
    await loggedGenerateObject({ section: 'nutrition-scan', userId: USER }, model)
    await expect(loggedGenerateObject({ section: 'nutrition-scan', userId: USER }, model))
      .rejects.toThrow(AI_DAILY_LIMIT_MESSAGE)
    await flush()
    expect(model).toHaveBeenCalledTimes(1)
    expect(await stored()).toBe(400)
    expect(h.calls).toHaveLength(1)
    expect(h.errors.filter(e => !e.message.startsWith('ai_daily_calls_high'))).toHaveLength(0)
  })

  it('holds across a restart: the count is in the database, on the account’s own local day', async () => {
    const { reserveAiCall, resetAiDailyLimitForTests } = await limiter()
    await reserveAiCall(USER)
    await reserveAiCall(USER)
    resetAiDailyLimitForTests()
    await reserveAiCall(USER)
    expect(await stored()).toBe(3)
  })

  it('never goes over the limit when calls arrive together', async () => {
    const { reserveAiCall } = await limiter()
    await setCount(397)
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => reserveAiCall(USER)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(3)
    expect(await stored()).toBe(400)
  })

  it('counts a request once when the count is slow and lands after the timeout', async () => {
    const { reserveAiCall } = await limiter()
    await setCount(0)
    const holder = await pool.connect()
    try {
      // The row is held, so the count's statement waits longer than it is given.
      await holder.query('BEGIN')
      await holder.query('SELECT 1 FROM rate_limits WHERE key = $1 FOR UPDATE', [key()])
      await reserveAiCall(USER)
      await holder.query('COMMIT')
    } finally {
      holder.release()
    }
    await expect.poll(stored).toBe(1)
    await reserveAiCall(USER)
    await reserveAiCall(USER)
    expect(await stored()).toBe(3)
  }, 15_000)

  it('carries a count the database certainly did not store, and drops one it may have', async () => {
    const { reserveAiCall } = await limiter()
    const real = pool.query.bind(pool) as (...a: unknown[]) => Promise<unknown>
    const failNextCount = (err: Error) => {
      const spy = vi.spyOn(pool, 'query').mockImplementation(((sql: string, params: unknown[]) => {
        if (!sql.startsWith('INSERT INTO rate_limits')) return real(sql, params)
        spy.mockRestore()
        return Promise.reject(err)
      }) as never)
    }
    failNextCount(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))
    await reserveAiCall(USER)
    await reserveAiCall(USER)
    expect(await stored()).toBe(2)
    failNextCount(new Error('Connection terminated unexpectedly'))
    await reserveAiCall(USER)
    await reserveAiCall(USER)
    expect(await stored()).toBe(3)
  })

  it('counts a billed retry, and gives back a request the provider answered with an HTTP error', async () => {
    const { loggedGenerateObject } = await instrument()
    let n = 0
    // 503 (not billed), then a good reply.
    await loggedGenerateObject({ section: 'nutrition-scan', userId: USER }, async () => {
      if (++n === 1) throw apiError(503)
      return { usage }
    })
    expect(await stored()).toBe(1)
    // A reply that misses the schema was billed, and so is its re-roll.
    let m = 0
    await loggedGenerateObject({ section: 'nutrition-scan', userId: USER }, async () => {
      if (++m === 1) throw new NoObjectGeneratedError({ message: 'no object', response: {} as never, usage: {} as never, finishReason: 'stop' })
      return { usage }
    })
    expect(await stored()).toBe(3)
  }, 15_000)

  it('refuses the Coach before its reply opens, with the notice every other AI route gives', async () => {
    const { POST } = await import('@/app/api/coach/route')
    await setCount(400)
    const res = await POST(new Request('http://localhost/api/coach', {
      method: 'POST',
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] }] }),
    }))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toEqual({ code: 'ai_paused', error: AI_DAILY_LIMIT_MESSAGE })
    expect(aiPausedMessage(res.status, body)).toBe(AI_DAILY_LIMIT_MESSAGE)
    expect(h.streamRequests).toBe(0)
  })

  it('counts each request of a stream, and refuses one at the limit with no request and no call row', async () => {
    const { loggedStreamText } = await instrument()
    await setCount(400)
    const errors: unknown[] = []
    const result = loggedStreamText({ section: 'coach', userId: USER }, { prompt: 'hi', onError: ({ error }) => { errors.push(error) } })
    await result.consumeStream()
    await flush()
    expect(h.streamRequests).toBe(0)
    expect(errors).toHaveLength(1)
    expect((await import('../provider-paused')).aiStreamErrorText(errors[0])).toBe(AI_DAILY_LIMIT_MESSAGE)
    expect(h.calls).toHaveLength(0)
  })

  it('leaves no failed row when a later step of a turn is refused: what reached the model is ok', async () => {
    const { loggedStreamText } = await instrument()
    await setCount(399)
    h.step = async () => ({
      stream: simulateReadableStream({ chunks: [
        { type: 'tool-call', toolCallId: 't1', toolName: 'look', input: '{}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'STOP' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } },
      ] }),
    })
    const errors: unknown[] = []
    const result = loggedStreamText({ section: 'coach', userId: USER }, {
      prompt: 'hi',
      tools: { look: tool({ inputSchema: z.object({}), execute: async () => 'seen' }) },
      stopWhen: stepCountIs(3),
      onError: ({ error }) => { errors.push(error) },
    })
    await result.consumeStream()
    await flush()
    expect(h.streamRequests).toBe(1)
    expect(errors.map(e => (e as Error).name)).toEqual(['AiDailyLimitError'])
    expect(h.calls.map(c => c.outcome)).toEqual(['ok'])
  })

  it('uses a place taken ahead for the first request, and counts it once', async () => {
    const { loggedStreamText } = await instrument()
    const { reserveAiCall } = await limiter()
    h.step = async () => ({ stream: simulateReadableStream({ chunks: [] }) })
    const reserved = await reserveAiCall(USER)
    await loggedStreamText({ section: 'coach', userId: USER, reserved }, { prompt: 'hi' }).consumeStream()
    expect(h.streamRequests).toBe(1)
    expect(await stored()).toBe(1)
  })

  it('gives back the Coach’s place when the route answers without calling the model', async () => {
    const { POST } = await import('@/app/api/coach/route')
    const queries = vi.spyOn(pool, 'query')
    const res = await POST(new Request('http://localhost/api/coach', {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
        intent: 'lift_why_weight',
      }),
    }))
    expect(res.status).toBe(400)
    // The place is given back behind the answer. Before it is counted the row also reads 0, so wait for
    // the giving back itself: left running, it takes one off the next test's count.
    const givenBack = () => queries.mock.calls.findIndex(([sql]) => String(sql).startsWith('UPDATE rate_limits'))
    await expect.poll(givenBack).toBeGreaterThan(-1)
    await queries.mock.results[givenBack()].value
    queries.mockRestore()
    expect(await stored()).toBe(0)
    expect(h.streamRequests).toBe(0)
  })

  const lookStep = async () => ({
    content: [{ type: 'tool-call', toolCallId: `t${++h.streamRequests}`, toolName: 'look', input: '{}' }],
    finishReason: { unified: 'tool-calls', raw: 'STOP' },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: [],
  })
  const threeSteps = async () => {
    const { loggedGenerateText, generateText } = await instrument()
    return loggedGenerateText({ section: 'nutrition-scan', userId: USER }, (abortSignal, settings) => generateText({
      ...settings, abortSignal, prompt: 'hi', stopWhen: stepCountIs(3),
      tools: { look: tool({ inputSchema: z.object({}), execute: async () => 'seen' }) },
    }))
  }

  it('counts every step of a generateText that takes several', async () => {
    h.generate = lookStep
    await threeSteps()
    expect(h.streamRequests).toBe(3)
    expect(await stored()).toBe(3)
  })

  it('refuses a later step at the limit, and logs what reached the model as ok', async () => {
    h.generate = lookStep
    await setCount(399)
    await expect(threeSteps()).rejects.toThrow(AI_DAILY_LIMIT_MESSAGE)
    await flush()
    expect(h.streamRequests).toBe(1)
    expect(await stored()).toBe(400)
    expect(h.calls.map(c => c.outcome)).toEqual(['ok'])
  })

  it('sends and counts nothing when the person leaves while the request is being counted', async () => {
    const { withAiLogging } = await instrument()
    const leave = new AbortController()
    const model = vi.fn(async () => ({ usage }))
    const call = withAiLogging({ section: 'nutrition-scan', userId: USER, abortSignal: leave.signal }, model)
    leave.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    expect(model).not.toHaveBeenCalled()
    expect(await stored()).toBe(0)
  })

  it('tells the owner once a day at 200, with the account id and the count and nothing else', async () => {
    const { reserveAiCall, resetAiDailyLimitForTests } = await limiter()
    await setCount(198)
    await reserveAiCall(USER)
    await flush()
    expect(h.errors).toHaveLength(0)
    await reserveAiCall(USER)
    await reserveAiCall(USER)
    // Another server copy, or the same one restarted.
    resetAiDailyLimitForTests()
    await reserveAiCall(USER)
    await flush()
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]).toMatchObject({ userId: OWNER, url: 'ai-daily-limit' })
    expect(h.errors[0].message).toBe(
      `ai_daily_calls_high: account ${USER} has made 200 AI model calls on ${todayInTz(TZ)} (limit 400)`)
  })

  it('tries the alert again on the next call when storing it failed, and still sends it once', async () => {
    const { reserveAiCall } = await limiter()
    await setCount(199)
    h.errorStoreFails = 1
    await reserveAiCall(USER)
    await flush()
    expect(h.errors).toHaveLength(0)
    await reserveAiCall(USER)
    await flush()
    await reserveAiCall(USER)
    await flush()
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0].message).toContain('has made 201 AI model calls')
  })

  it('still tells the owner when the claim to do so is answered late', async () => {
    const { reserveAiCall } = await limiter()
    await setCount(199)
    const alertKey = `ai-day-alert:${USER}:${todayInTz(TZ)}`
    const holder = await pool.connect()
    try {
      // Another claim is open, so this one waits longer than it is given, and lands when that one is undone.
      await holder.query('BEGIN')
      await holder.query('INSERT INTO rate_limits (key, count, window_start) VALUES ($1, 1, now())', [alertKey])
      await reserveAiCall(USER)
      await holder.query('ROLLBACK')
    } finally {
      holder.release()
    }
    await expect.poll(async () =>
      (await pool.query('SELECT 1 FROM rate_limits WHERE key = $1', [alertKey])).rows.length).toBe(1)
    await reserveAiCall(USER)
    await flush()
    await reserveAiCall(USER)
    await flush()
    expect(h.errors).toHaveLength(1)
  }, 15_000)
})

describe('when the count cannot be read (#4631)', () => {
  beforeEach(async () => {
    vi.stubEnv('DATABASE_URL', '')
    ;(await limiter()).resetAiDailyLimitForTests()
  })
  afterEach(() => { vi.unstubAllEnvs() })

  it('lets calls through, and still stops this process at the limit', async () => {
    const { reserveAiCall, AI_DAILY_CALL_LIMIT } = await limiter()
    for (let i = 0; i < AI_DAILY_CALL_LIMIT; i++) await reserveAiCall(USER)
    await expect(reserveAiCall(USER)).rejects.toThrow(AI_DAILY_LIMIT_MESSAGE)
  })
})

describe('what a screen is told (#4631)', () => {
  it('answers in the paused notice’s shape, so a screen that shows that one shows this', async () => {
    const { AiDailyLimitError } = await limiter()
    const { aiPausedResponse } = await import('../provider-paused')
    const res = aiPausedResponse(new AiDailyLimitError())!
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ code: 'ai_paused', error: AI_DAILY_LIMIT_MESSAGE })
    expect(aiPausedMessageFromError(new Error(AI_DAILY_LIMIT_MESSAGE))).toBe(AI_DAILY_LIMIT_MESSAGE)
  })
})
