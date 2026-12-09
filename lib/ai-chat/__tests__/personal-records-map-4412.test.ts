import { describe, it, expect } from 'vitest'
import { buildChatTools } from '@/lib/ai-chat/tools'
import type { WorkoutRepository } from '@/lib/data/repository'

// #4412: listPersonalRecords returns a Map; the tool used to run Object.entries on it and so
// always returned `{ records: {} }`.
describe('getPersonalRecords chat tool returns the records the repository holds (#4412)', () => {
  it('lists every lift of the Map, with its unit', async () => {
    const repo = {
      listPersonalRecords: async () => new Map([['Made-up Squat', 140], ['Made-up Bench', 100]]),
      listExerciseNameTypes: async () => [
        { name: 'Made-up Squat', exerciseType: 'barbell' },
        { name: 'Made-up Bench', exerciseType: 'barbell' },
      ],
    } as unknown as WorkoutRepository
    const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-12-01')
    const out = (await tools.getPersonalRecords.execute!({}, { toolCallId: 't', messages: [] })) as { records: Record<string, unknown> }
    expect(out.records).toEqual({
      'Made-up Squat': { estimated1rm: 140, unit: 'kg' },
      'Made-up Bench': { estimated1rm: 100, unit: 'kg' },
    })
  })
})
