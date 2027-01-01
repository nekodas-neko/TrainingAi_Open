// #5366: the phase structure chosen in the builder is the one the program gets. Mocks only: the model's
// answer is a fixture.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005366', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('ai', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  generateObject: async () => ({ object: {
    name: 'Test', reasoning: 'Built.',
    sessions: [{ icon: '🫸', exercises: [{ name: 'Bench Press', exerciseRole: 'primary', progressionStyleName: 'General' }] }],
  } }),
}))
vi.mock('@/lib/ai/instrument', () => ({ loggedGenerateObject: async (_meta: unknown, run: () => Promise<unknown>) => run() }))

const phaseSet = (id: string, name: string, isDefault = false) => ({
  id, name, isDefault, phases: [{ id: `${id}-0`, phaseSetId: id, position: 0, name: 'Build', durationCycles: 4, phaseType: 'normal' }],
})
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listExerciseLibrary: async () => [{ id: '1', name: 'Bench Press', muscles: [{ muscle: 'Chest', role: 'main' }], equipment: ['barbell'] }],
    listProgressionStyles: async () => [{ id: 'st', name: 'General', sets: Array(3).fill({ reps: 12, restSec: 60 }) }],
    listInjuries: async () => [],
    listPrograms: async () => [],
    listPhaseSets: async () => [phaseSet('standard', 'Standard', true), phaseSet('hyp', 'Hypertrophy Progression'), phaseSet('own', 'My block')],
  }),
}))

const setFor = async (phaseStructureName?: string) => {
  const { POST } = await import('@/app/api/generate-program/route')
  const res = await POST(new Request('http://localhost/api/generate-program', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      programName: 'Test', equipment: ['full_gym'], sessionsPerWeek: 1, timePerSessionMinutes: 60, musclesToFocus: ['Chest'],
      goal: 'hypertrophy', progressionMode: 'phase', phaseStructureName, totalWeeks: 8, scheduleType: 'rotation', rotationRestAfterN: 3,
    }),
  }))
  expect(res.status).toBe(200)
  return (await res.json()).program.phaseSetId
}

describe('the phase set a generated program gets (#5366)', () => {
  it('is the one chosen, not the goal’s', async () => expect(await setFor('My block')).toBe('own'))
  it('is the goal’s when none was chosen', async () => {
    expect(await setFor('AI Dynamic')).toBe('hyp')
    expect(await setFor()).toBe('hyp')
  })
})
