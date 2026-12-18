// #4449 item 2, through the route: the model is a stub (nothing real is called). A thread with two earlier
// turns of large read results is saved, the third question is sent, and what the model is handed holds none of
// those bodies while the saved thread is unchanged. Needs DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000444901'
const state = vi.hoisted(() => ({ calls: [] as { system: string; messages: unknown[] }[] }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000444901', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ listInjuries: async () => [] }) }))
vi.mock('@ai-sdk/google', () => ({ google: { tools: { googleSearch: () => ({}) } } }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedStreamText: (_meta: unknown, args: { system: string; messages: unknown[] }) => {
    state.calls.push(args)
    return { toUIMessageStream: () => new ReadableStream({ start: c => c.close() }) }
  },
}))

const text = (t: string) => ({ type: 'text' as const, text: t })
const big = (n: number) => ({ rows: Array.from({ length: 60 }, (_, i) => ({ date: `2026-02-${String((i % 28) + 1).padStart(2, '0')}`, note: `made-up body ${n}-${i}` })) })
const readPart = (n: number) => ({ type: 'tool-getRecoveryData', toolCallId: `c${n}`, state: 'output-available', input: { fromDate: '2026-02-01', toDate: '2026-02-14' }, output: big(n) })
const messages = [
  { role: 'user', parts: [text('first')] }, { role: 'assistant', parts: [readPart(1), text('one')] },
  { role: 'user', parts: [text('second')] }, { role: 'assistant', parts: [readPart(2), text('two')] },
  { role: 'user', parts: [text('and the week before?')] },
]

async function post(body: unknown) {
  const { POST } = await import('@/app/api/coach/route')
  return POST(new Request('http://localhost/api/coach', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
}

describe.skipIf(!canRun)('/api/coach sends earlier read results as stubs (#4449)', () => {
  beforeAll(async () => {
    const { getDb, ensureSchema } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    await ensureSchema()
    await getDb().execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${ME}, 'stub-4449@example.com', 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
  })
  afterAll(async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    await getDb().execute(sql`DELETE FROM users WHERE id = ${ME}`)
  })
  beforeEach(() => { state.calls = [] })

  it('hands the model none of the earlier bodies, and the request is not changed', async () => {
    const body = { messages }
    const before = JSON.stringify(body)
    const res = await post(body)
    expect(res.status).toBe(200)
    const sent = JSON.stringify(state.calls[0].messages)
    expect(sent).not.toContain('made-up body 1-')
    expect(sent).not.toContain('made-up body 2-')
    expect(sent).toContain('result omitted from an earlier turn')
    expect(JSON.stringify(body)).toBe(before)
  })
})
