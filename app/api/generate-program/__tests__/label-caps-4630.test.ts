// #4630 item 5 — each case keeps one valid label beside the oversized one, so on `main` it is a plan the
// route would build (the 400 can only come from the cap). `equipment` and `musclesToFocus` have a per-item and a per-list cap. Fake Gemini; no real call.
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4630', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
const set = (reps: number, restSec: number) => ({ reps, restSec })
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listExerciseLibrary: async () => [{ id: '1', name: 'Bench Press', muscles: [{ muscle: 'Chest', role: 'main' }], equipment: ['barbell'] }],
    listProgressionStyles: async () => [{ id: 'st-g', name: 'General', sets: Array(3).fill(set(12, 60)) }],
    listInjuries: async () => [],
    listPrograms: async () => [],
    insertAiCallLog: async () => {},
  }),
}))

import { POST } from '@/app/api/generate-program/route'

beforeEach(() => gemini.reset())

const BODY = {
  programName: 'Test', equipment: ['full_gym'], sessionsPerWeek: 1, timePerSessionMinutes: 60,
  musclesToFocus: ['Chest'], goal: 'hypertrophy', progressionMode: 'linear', totalWeeks: 12,
  scheduleType: 'rotation', rotationRestAfterN: 3,
}
const call = (over: Record<string, unknown>) => POST(new Request('http://localhost/api/generate-program', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...BODY, ...over }),
})) as Promise<Response>

it.each([
  ['an equipment label over the cap', { equipment: ['full_gym', 'x'.repeat(61)] }],
  ['a muscle label over the cap', { musclesToFocus: ['Chest', 'y'.repeat(61)] }],
  ['too many equipment labels', { equipment: ['full_gym', ...Array.from({ length: 40 }, (_, i) => `e${i}`)] }],
  ['too many muscle labels', { musclesToFocus: ['Chest', ...Array.from({ length: 40 }, (_, i) => `m${i}`)] }],
])('refuses %s with a 400 and no model call', async (_n, over) => {
  const res = await call(over)
  expect(res.status).toBe(400)
  expect(gemini.requests).toHaveLength(0)
})

it('still accepts ordinary labels', async () => {
  gemini.script(text({ name: 'Plan', reasoning: 'Built.', sessions: [{ icon: 'x', exercises: [{ name: 'Bench Press', exerciseRole: 'primary', progressionStyleName: 'General' }] }] }))
  const res = await call({ equipment: ['barbell', 'dumbbell'], musclesToFocus: ['Chest', 'Upper back'] })
  expect(res.status).toBe(200)
})
