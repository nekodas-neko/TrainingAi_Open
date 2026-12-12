// #4007: a failed read of the typed 1RM estimates before the store is logged (through `logError`, one
// line, no row values), like the other reads the store needs, and the plan is still stored as generated:
// the read resolves with no estimates instead of throwing. Fake repository; 0 model requests.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { loadRestateReads, liftWorkingBases } from '../lift-preference-read'
import type { WorkoutRepository } from '@/lib/data/repository'

const repo = (estimatesFail: boolean) => ({
  getLastExerciseLogsBatch: async () => new Map(),
  listPersonalRecords: async () => [],
  getLastRealOneRmBatch: async () => new Map(),
  getExerciseEstimates: async () => { if (estimatesFail) throw new Error('estimates read failed (test)'); return [] },
}) as unknown as WorkoutRepository

describe('a failed estimates read before the store (#4007)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('loadRestateReads logs it once and still resolves, with no estimates', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reads = await loadRestateReads(repo(true), 'u1', ['A', 'B'])
    expect(reads.estimates).toEqual([])
    const lines = err.mock.calls.map(c => c.join(' '))
    expect(lines.filter(l => l.includes('typed 1RM estimates failed'))).toHaveLength(1)
    expect(lines.join('\n')).toContain('estimates read failed (test)')
  })

  it('the working-basis read logs it the same way', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const bases = await liftWorkingBases(repo(true), 'u1', ['A'], new Map())
    expect(bases.get('A')).toBeNull()
    expect(err.mock.calls.map(c => c.join(' ')).filter(l => l.includes('typed 1RM estimates failed'))).toHaveLength(1)
  })

  it('a read that works logs nothing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await loadRestateReads(repo(false), 'u1', ['A'])
    expect(err).not.toHaveBeenCalled()
  })
})
