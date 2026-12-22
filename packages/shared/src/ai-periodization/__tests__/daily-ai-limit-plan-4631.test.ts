// #4631: at the daily AI limit a workout plan falls back to the program as written, as after any failed
// model call, says why, and reports that no model was asked. Model mocked; made-up lifts and numbers.
import { describe, it, expect, vi } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import { SCENARIOS, SESSION_ID, fakeRepo } from './fixtures/lift-preference-scenarios'

vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => structuredClone(SCENARIOS[0].signals),
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async () => {
    const { AiDailyLimitError } = await import('@/lib/ai/daily-limit')
    throw new AiDailyLimitError()
  },
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')

describe('a plan at the daily AI limit (#4631)', () => {
  it('stores the program as written, names the limit, and spends none of the hourly model allowance', async () => {
    const stored: AiPrescription[] = []
    const program = {
      id: 'prog-1', createdAt: new Date(0), trainingGoal: 'strength', phaseMode: 'ai_dynamic',
      sessions: [{
        id: SESSION_ID, timeBudgetMinutes: 90,
        exercises: ['Lift p', 'Lift s', 'Lift a'].map(exerciseName => ({ exerciseName, progressionStyleId: 'style-1' })),
      }],
    }
    const store = async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return true }
    const repo = fakeRepo(SCENARIOS[0].phase, [], {
      getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
      getActiveProgram: async () => program,
      listProgressionStyles: async () => [{ id: 'style-1', name: 'Straight', sets: [{ pct: 70, reps: 8, restSec: 90 }] }],
      storePrescription: store,
      storePrescriptionForCurrentPreferences: async (u: string, s: string, p: AiPrescription) => { await store(u, s, p); return { stored: true, prescription: p } },
      listPersonalRecords: async () => new Map(),
      getLastRealOneRmBatch: async () => new Map(),
      getExerciseEstimates: async () => [],
      getLastExerciseLogsBatch: async () => new Map(),
    })
    const res = await generatePrescriptionForSession('user-4631-plan', SESSION_ID, repo as WorkoutRepository, 'Australia/Brisbane')
    expect(res).toMatchObject({ ok: true, noModelCall: true })
    expect(stored.at(-1)?.reasoning).toBe('You have reached today’s AI limit, which resets at midnight, so this is your program as written.')
  })
})
