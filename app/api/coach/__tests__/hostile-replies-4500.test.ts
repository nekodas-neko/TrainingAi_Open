// #4500 — a bad reply from Google itself, through the real SDK, the instrument wrapper and the Coach
// route's stream. Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
//
// #4508 and #4509 (a billing refusal asked once; a connection cut mid-reply ends in an error part and
// one logged failure) are ordinary rows now.
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const logs: Array<{ section: string; ok: boolean }> = []
const recorded = recordingRepository(() => ({
  listInjuries: async () => [],
  insertAiCallLog: async (row: { section: string; ok: boolean }) => { logs.push(row) },
}), ['listInjuries'])
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => recorded.repo, getRepository: async () => recorded.repo }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { POST } from '@/app/api/coach/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); logs.length = 0; recorded.reset() })

runHostileTable({
  section: 'coach',
  kind: 'stream',
  call: () => POST(new Request('http://localhost/api/coach', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How is my week going?' }] }] }),
  })) as Promise<Response>,
  saved: () => recorded.writes(),
  reports: () => reportServerError.mock.calls,
  logged: () => logs,
  good: { script: [text('Your week is on track.')], check: (_res, body) => expect(body).toContain('Your week is on track.') },
})
