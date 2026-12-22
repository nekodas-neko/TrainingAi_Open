// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper. Only the
// HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts); the route runs unmocked.
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const recorded = recordingRepository(() => ({ listExerciseLibrary: async () => [], insertAiCallLog: (row: unknown) => insertAiCallLog(row) }), ['listExerciseLibrary'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/exercises/generate/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

runHostileTable({
  section: 'exercises-generate',
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/exercises/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'cable row' }),
  }) as never) as Promise<Response>,
  // The route writes nothing itself; the one thing a good reply leaves is the answer.
  saved: () => recorded.writes(),
  savesOnSuccess: false,
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: {
    script: [text({ normalizedName: 'Cable Row', instructions: 'Sit tall. Pull to the ribs. Pause. Return slowly.', muscles: [{ muscle: 'Lats', role: 'main' }], equipment: ['cable'] })],
    check: (_res, body) => expect(body).toMatchObject({ normalizedName: 'Cable Row', equipment: ['cable'] }),
  },
})
