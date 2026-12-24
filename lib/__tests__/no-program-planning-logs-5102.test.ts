// #5102 point 2: an empty workout is what was done last, and nothing a plan is built from. Made-up
// numbers; the repository and database are stubs and no model is reachable.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'

const LIFT = 'Made Up Press'
const exercise = { id: 'ex-1', sessionId: 'sess-1', position: 0, exerciseName: LIFT, exerciseRole: 'primary', muscleGroups: [] }
const sess = { id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, exercises: [exercise] }
const program = { id: 'prog-1', phaseMode: 'manual', schedule: null, sessions: [sess] }
const log = (weightKg: number, styleName?: string, noProgram?: boolean) => new Map([[LIFT, {
  styleName, noProgram, loggedAt: new Date('2026-12-20T00:00:00Z'), sets: [{ weightKg, reps: 8 }],
}]])
const answers: Record<string, (args: unknown[]) => unknown> = {
  getActiveProgram: () => program,
  listProgressionStyles: () => [{ id: 'style-1', name: 'Heavy', sets: [{ pct: 90, reps: 3, restSec: 180, useFor1rm: true }] }],
  listExerciseLibrary: () => [{ name: LIFT, equipment: ['Barbell'], muscles: [], exerciseType: 'weighted' }],
  getProgramPhaseState: () => ({ phases: [], sessionCounts: new Map() }),
  // The newest log is an empty workout's, at 100 with no style; the newest program log was 50 in "Heavy".
  getLastExerciseLogsBatch: ([, , , opts]) => (opts as { forPlan?: boolean } | undefined)?.forPlan ? log(50, 'Heavy') : log(100, undefined, true),
  getLastRealOneRmBatch: () => new Map(),
  listPersonalRecords: () => new Map(),
  getExerciseEstimates: () => [],
  getDayExerciseNames: () => [],
  listExercisePreferences: () => new Map(),
  getLastCompletedWorkoutBySession: () => new Map(),
  getExerciseType: () => 'weighted',
  getExerciseHistoryRows: () => [{ id: 'a', loggedAt: new Date('2026-12-20T00:00:00Z'), sessionName: 'Workout', phaseType: 'no_program', isEarlyDeload: false, exerciseDeloaded: false, sets: [] }],
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005102', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) =>
      method in answers ? answers[method](args) : [],
  }),
}))

describe('planning reads skip empty workouts (#5102)', () => {
  it.each(['sess-1', 'all'])('keeps the program’s style and load, and shows what was lifted (session=%s)', async param => {
    const { GET } = await import('@/app/api/workout-data/route')
    const body = await (await GET(new NextRequest(`http://x/api/workout-data?session=${param}`))).json()
    const [lift] = param === 'all' ? body.perSession['sess-1'].exercises : body.exercises
    expect({ style: lift.styleName, opensOn: lift.latestWeight, last: lift.lastSetWeights })
      .toEqual({ style: 'Heavy', opensOn: 50, last: [100] })
  })

  it('reads the newest logs once where none is from an empty workout', async () => {
    const { GET } = await import('@/app/api/workout-data/route')
    const asked: unknown[] = []
    const real = answers.getLastExerciseLogsBatch
    answers.getLastExerciseLogsBatch = args => { asked.push(args[3]); return log(50, 'Heavy') }
    await GET(new NextRequest('http://x/api/workout-data?session=sess-1'))
    answers.getLastExerciseLogsBatch = real
    expect(asked).toEqual([undefined])
  })

  it('says which history entries came from an empty workout', async () => {
    const { GET } = await import('@/app/api/exercise-history/route')
    const body = await (await GET(new NextRequest(`http://x/api/exercise-history?name=${encodeURIComponent(LIFT)}`))).json()
    expect(body.entries[0].noProgram).toBe(true)
  })

  it('leaves empty workouts out of the trend a plan is made from', async () => {
    const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
    const asked: string[] = []
    const adapter = Object.create(PostgresWorkoutRepository.prototype)
    Object.defineProperty(adapter, 'db', { value: { execute: async (query: SQL) => {
      const { sql, params } = new PgDialect().sqlToQuery(query)
      asked.push(`${sql} ${params.join(' ')}`)
      return { rows: [] }
    } } })
    await adapter.listRecent1rm('u', { forPlan: true })
    await adapter.getExercise1rmHistory('u', [LIFT], 'UTC', undefined, { forPlan: true })
    await adapter.getLastExerciseLogsBatch('u', [LIFT], undefined, { forPlan: true })
    await adapter.getExercise1rmHistory('u', [LIFT], 'UTC')
    await adapter.getLastExerciseLogsBatch('u', [LIFT])
    // The Health tab's strength card shows this one, so it keeps every workout.
    await adapter.listRecent1rm('u')
    expect(asked.map(q => q.includes('no_program'))).toEqual([true, true, true, false, false, false])
  })
})

describe('the basis a logged set was planned from (#5102)', () => {
  // 80 kg planned from a program log, then 150 kg in an empty workout: saving the next program log again
  // must read past the empty one, or its estimate and the planned weight move with no change made.
  it('is never read from an empty workout', async () => {
    const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
    const logs = [{ estimated_1rm: 100, noProgram: false, at: 1 }, { estimated_1rm: 175, noProgram: true, at: 2 }]
    const adapter = Object.create(PostgresWorkoutRepository.prototype)
    Object.defineProperty(adapter, 'db', { value: { execute: async (query: SQL) => {
      const skips = /phase_type is distinct from/i.test(new PgDialect().sqlToQuery(query).sql)
      return { rows: [...logs].filter(l => !skips || !l.noProgram).sort((a, b) => b.at - a.at).slice(0, 1) }
    } } })
    expect(await adapter.getPrescriptionBasisBefore('u', LIFT, new Date())).toBe(100)
  })
})
