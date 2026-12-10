// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper. Only the
// HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts); the route runs unmocked.
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
// Every call the route makes is recorded; only the three reads below are allowed, and the log row.
const recorded = recordingRepository(() => ({
    listExerciseLibrary: async () => [{ id: 'r1', name: 'Barbell Row', muscles: [{ muscle: 'Lats', role: 'main' }], equipment: ['barbell'] }],
    listProgressionStyles: async () => [{ id: 's1', name: 'Standard' }],
    listInjuries: async () => [],
    insertAiCallLog: (row: unknown) => insertAiCallLog(row),
}), ['listExerciseLibrary', 'listProgressionStyles', 'listInjuries'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/builder-chat/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

const program = { name: 'Plan', sessions: [{ name: 'Pull', icon: 'dumbbell', exercises: [{ name: 'Barbell Row', exerciseRole: 'accessory', mainMuscles: ['Lats'], secondaryMuscles: [] }] }] }

runHostileTable({
  section: 'builder-chat',
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/builder-chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'keep it', program, chatHistory: [], equipment: ['barbell'] }),
  })) as Promise<Response>,
  // The route answers with the edited program and stores nothing: the builder client saves it.
  saved: () => recorded.writes(),
  savesOnSuccess: false,
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: {
    script: [text({ response: 'Kept.', program: { name: 'Plan', sessions: [{ name: 'Pull', icon: '🫷', exercises: [{ name: 'Barbell Row', exerciseRole: 'accessory', progressionStyleName: 'Standard' }] }] } })],
    check: (_res, body) => expect(body).toMatchObject({ response: 'Kept.', program: { sessions: [{ name: 'Pull' }] } }),
  },
})
