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
const set = (reps: number, restSec: number) => ({ reps, restSec })
const recorded = recordingRepository(() => ({
    listExerciseLibrary: async () => [
      { id: '1', name: 'Bench Press', muscles: [{ muscle: 'Chest', role: 'main' }], equipment: ['barbell'] },
      { id: '2', name: 'Barbell Row', muscles: [{ muscle: 'Lats', role: 'main' }], equipment: ['barbell'] },
    ],
    listProgressionStyles: async () => [{ id: 'st-g', name: 'General', sets: Array(3).fill(set(12, 60)) }],
    listInjuries: async () => [],
    listPrograms: async () => [],
    insertAiCallLog: (row: unknown) => insertAiCallLog(row),
}), ['listExerciseLibrary', 'listProgressionStyles', 'listInjuries', 'listPrograms'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/generate-program/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

const BODY = {
  programName: 'Test', equipment: ['full_gym'], sessionsPerWeek: 1, timePerSessionMinutes: 60,
  musclesToFocus: ['Chest', 'Lats'], goal: 'hypertrophy', progressionMode: 'linear', totalWeeks: 12,
  scheduleType: 'rotation', rotationRestAfterN: 3,
}

runHostileTable({
  section: 'generate-program',
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/generate-program', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(BODY),
  })) as Promise<Response>,
  // The route answers with the program and stores nothing: the builder client saves it.
  saved: () => recorded.writes(),
  savesOnSuccess: false,
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: {
    script: [text({ name: 'Plan', reasoning: 'Built.', sessions: [{ icon: '🏋️', exercises: [
      { name: 'Bench Press', exerciseRole: 'primary', progressionStyleName: 'General' },
      { name: 'Barbell Row', exerciseRole: 'secondary', progressionStyleName: 'General' },
    ] }] })],
    check: (_res, body) => expect(body).toMatchObject({ program: { name: 'Plan', sessions: [{ exercises: [{ name: 'Bench Press' }, { name: 'Barbell Row' }] }] } }),
  },
})
