// #4630 item 1 — the "build something similar" reference block prints the existing program's names
// cleaned and JSON-quoted, so a stored name cannot take a line of its own. Fake Gemini: no real call.
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4630', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))

const REF_ID = '11111111-1111-4111-8111-111111111111'
const set = (reps: number, restSec: number) => ({ reps, restSec })
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listExerciseLibrary: async () => [
      { id: '1', name: 'Bench Press', muscles: [{ muscle: 'Chest', role: 'main' }], equipment: ['barbell'] },
    ],
    listProgressionStyles: async () => [{ id: 'st-g', name: 'General', sets: Array(3).fill(set(12, 60)) }],
    listInjuries: async () => [],
    listPrograms: async () => [{
      id: REF_ID, name: 'Block\nA',
      sessions: [{ name: 'Day\n1', exercises: [{ exerciseName: 'Bench\nPress', exerciseRole: 'primary', styleId: 'st-g' }] }],
    }],
    insertAiCallLog: async () => {},
  }),
}))

import { POST } from '@/app/api/generate-program/route'

beforeEach(() => gemini.reset())

it('prints reference names on one line each, JSON-quoted', async () => {
  gemini.script(text({ name: 'Plan', reasoning: 'Built.', sessions: [{ icon: 'x', exercises: [
    { name: 'Bench Press', exerciseRole: 'primary', progressionStyleName: 'General' },
  ] }] }))
  await POST(new Request('http://localhost/api/generate-program', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      programName: 'Test', equipment: ['full_gym'], sessionsPerWeek: 1, timePerSessionMinutes: 60,
      musclesToFocus: ['Chest'], goal: 'hypertrophy', progressionMode: 'linear', totalWeeks: 12,
      scheduleType: 'rotation', rotationRestAfterN: 3, referenceProgramId: REF_ID,
    }),
  })) as Response
  const prompt = JSON.stringify(gemini.requests[0].body)
  expect(prompt).toContain('existing \\"Block A\\"')
  expect(prompt).toContain('- \\"Day 1\\": \\"Bench Press\\" (primary, \\"General\\")')
})
