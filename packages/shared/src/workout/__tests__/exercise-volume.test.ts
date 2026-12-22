import { describe, it, expect } from 'vitest'
import { priceExerciseVolume, bodyweightKgAtOrBefore } from '../exercise-volume'
import { LogExercisePayloadSchema } from '../log-payload'

const repoWith = (weights: { date: string; weightKg?: number }[]) => ({
  listBodyMetrics: async (_u: string, from: string, to: string) =>
    weights.filter(w => w.date >= from && w.date <= to).sort((a, b) => b.date.localeCompare(a.date)),
}) as unknown as Parameters<typeof bodyweightKgAtOrBefore>[0]

describe('priceExerciseVolume (#4315)', () => {
  const repo = repoWith([{ date: '2026-11-01', weightKg: 90 }, { date: '2026-11-09', weightKg: 80 }, { date: '2026-11-20', weightKg: 200 }])
  const base = { userId: 'u', exerciseName: 'Pull-Up', exerciseType: 'bodyweight', loggedDate: '2026/11/10' }

  it('prices a bodyweight set at the latest weigh-in at or before the day', async () => {
    expect(await priceExerciseVolume(repo, { ...base, weights: [0, 0], reps: [5, 5] })).toEqual({ volume: 800, avgReps: 5 })
  })
  it('never goes negative for assisted work', async () => {
    expect((await priceExerciseVolume(repo, { ...base, weights: [-100], reps: [5] })).volume).toBe(0)
  })
  it('prices a non-bodyweight type from the raw weights and reads no weigh-in', async () => {
    const spy = { listBodyMetrics: async () => { throw new Error('should not be read') } } as never
    expect((await priceExerciseVolume(spy, { ...base, exerciseName: 'Row', exerciseType: 'weighted', weights: [50], reps: [8] })).volume).toBe(400)
  })
  it('falls back to the added load when there is no weigh-in', async () => {
    expect((await priceExerciseVolume(repoWith([]), { ...base, weights: [10], reps: [5] })).volume).toBe(50)
  })
})

describe('log payload time bounds (#4316)', () => {
  const ok = { sessionName: 'x', exercise: 'x', weights: [1], reps: [1], sets: 1 }
  it.each(['workoutStartedAt', 'warmupEndedAtMs'])('%s rejects a value that is not a plausible epoch ms', key => {
    expect(LogExercisePayloadSchema.safeParse({ ...ok, [key]: 1e20 }).success).toBe(false)
    expect(LogExercisePayloadSchema.safeParse({ ...ok, [key]: 5 }).success).toBe(false)
    expect(LogExercisePayloadSchema.safeParse({ ...ok, [key]: 1.5e12 + 0.5 }).success).toBe(false)
    expect(LogExercisePayloadSchema.safeParse({ ...ok, [key]: 1_780_000_000_000 }).success).toBe(true)
  })
})
