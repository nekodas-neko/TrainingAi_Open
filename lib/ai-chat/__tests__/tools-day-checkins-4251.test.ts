import { describe, it, expect } from 'vitest'
import { buildChatTools } from '@/lib/ai-chat/tools'
import type { WorkoutRepository } from '@/lib/data/repository'

const morning = (over: Record<string, unknown> = {}) => ({
  id: 'c1', userId: 'u1', logDate: '2026-12-01', phase: 'morning',
  wakeMood: 2, motivation: 3, restingSoreness: 4,
  perceivedRecovery: 3, perceivedRecoveryTouched: false,
  sleepQualityFeel: 4, sleepQualityFeelTouched: false,
  illnessContext: null, soreMuscles: [], journal: null,
  ...over,
})

const run = async (m: unknown) => {
  const repo = { getDayCheckin: async (_u: string, _d: string, phase: string) => (phase === 'morning' ? m : null) } as unknown as WorkoutRepository
  const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-12-01')
  return (await tools.getDayCheckins.execute!({ date: null }, { toolCallId: 't', messages: [] })) as { morning: Record<string, unknown> | null }
}

describe('getDayCheckins chat tool (#4251)', () => {
  it('hides untouched scales and the retired columns', async () => {
    const { morning: m } = await run(morning())
    expect(m).toMatchObject({ perceivedRecovery: null, sleepQualityFeel: null })
    for (const k of ['wakeMood', 'motivation', 'restingSoreness', 'perceivedRecoveryTouched', 'sleepQualityFeelTouched']) {
      expect(m).not.toHaveProperty(k)
    }
  })

  it('keeps a scale the person touched, in stored 1 = best direction', async () => {
    const { morning: m } = await run(morning({ sleepQualityFeel: 2, sleepQualityFeelTouched: true }))
    expect(m).toMatchObject({ sleepQualityFeel: 2, perceivedRecovery: null })
  })

  it('returns null morning when there is no row', async () => {
    expect((await run(null)).morning).toBeNull()
  })

  it('says which way the scales run', () => {
    const tools = buildChatTools({} as WorkoutRepository, 'u1', 'Australia/Brisbane', '2026-12-01')
    expect(tools.getDayCheckins.description).toMatch(/1 = best, 5 = worst/)
  })
})
