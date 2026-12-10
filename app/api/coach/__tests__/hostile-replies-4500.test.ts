// #4500 — a bad reply from Google itself, through the real SDK, the instrument wrapper and the Coach
// route's stream. Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
//
// The two `knownDefects` below are real failures this table found and that are too big for this PR;
// each is an issue. They run with `it.fails`, so the day one is fixed its line goes red here and the
// entry is deleted.
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const logs: Array<{ section: string; ok: boolean }> = []
const writes = vi.fn()
vi.mock('@/lib/data', () => {
  const repo = {
    listInjuries: async () => [],
    insertAiCallLog: async (row: { section: string; ok: boolean }) => { logs.push(row) },
    // Anything the Coach could save on its own would land on one of these.
    createProgram: (...a: unknown[]) => writes(...a), updateProgram: (...a: unknown[]) => writes(...a),
  }
  return { getRepositoryAsync: async () => repo, getRepository: async () => repo }
})
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { POST } from '@/app/api/coach/route'

beforeEach(() => { gemini.reset(); logs.length = 0; writes.mockClear() })

runHostileTable({
  section: 'coach',
  kind: 'stream',
  call: () => POST(new Request('http://localhost/api/coach', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How is my week going?' }] }] }),
  })) as Promise<Response>,
  saved: () => writes.mock.calls.length,
  logged: () => logs,
  good: { script: [text('Your week is on track.')], check: (_res, body) => expect(body).toContain('Your week is on track.') },
  knownDefects: {
    // Coach retries a billing refusal like any 429: the SDK's own `maxRetries: 2` cannot tell them apart.
    'billing-429': 'ISSUE_BILLING_RETRY',
    // A connection that dies mid-reply rejects the response body, and no `ai_call_log` row is written.
    'stream-cut-in-tool-call': 'ISSUE_STREAM_CUT',
  },
})
