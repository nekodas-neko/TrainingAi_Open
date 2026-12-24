// #5102 point 1: a best set in an empty workout is the record, and no planned weight comes from it.
// Made-up numbers; the repository is a stub and no model is reachable.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'

const LIFT = 'Made Up Press'
const exercise = { id: 'ex-1', sessionId: 'sess-1', position: 0, exerciseName: LIFT, styleId: 'style-1', exerciseRole: 'primary', muscleGroups: [] }
const sess = { id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, exercises: [exercise] }
const program = { id: 'prog-1', phaseMode: 'manual', schedule: null, sessions: [sess] }
const answers: Record<string, (args: unknown[]) => unknown> = {
  getActiveProgram: () => program,
  listProgressionStyles: () => [{ id: 'style-1', name: 'Standard', sets: [{ pct: 80, reps: 8, restSec: 90, useFor1rm: true }] }],
  listExerciseLibrary: () => [{ name: LIFT, equipment: ['Barbell'], muscles: [], exerciseType: 'weighted' }],
  getProgramPhaseState: () => ({ phases: [], sessionCounts: new Map() }),
  getLastExerciseLogsBatch: () => new Map(),
  getLastRealOneRmBatch: () => new Map(),
  // The record is 125, set in an empty workout; no other workout has this lift.
  listPersonalRecords: ([, opts]) => (opts as { forPlan?: boolean } | undefined)?.forPlan ? new Map() : new Map([[LIFT, 125]]),
  getExerciseEstimates: () => [{ exerciseName: LIFT, estimated1rm: 60 }],
  getDayExerciseNames: () => [],
  listExercisePreferences: () => new Map(),
  getLastCompletedWorkoutBySession: () => new Map(),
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

describe('a record set in an empty workout (#5102)', () => {
  it.each(['sess-1', 'all'])('plans from the typed weight and still shows the record (session=%s)', async param => {
    const { GET } = await import('@/app/api/workout-data/route')
    const res = await GET(new NextRequest(`http://x/api/workout-data?session=${param}`))
    const body = await res.json()
    const [lift] = param === 'all' ? body.perSession['sess-1'].exercises : body.exercises
    expect({ plannedFrom: lift.estimated1rm, record: lift.allTimePr1rm }).toEqual({ plannedFrom: 60, record: 125 })
  })

  it('takes the other workouts’ best for planning only where the empty one holds the record', async () => {
    const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
    const rows = [
      { exercise_name: 'held by empty', estimated_1rm: 125, empty_best: 125, other_best: 80 },
      { exercise_name: 'only empty', estimated_1rm: 90, empty_best: 90, other_best: null },
      { exercise_name: 'beaten by a program', estimated_1rm: 140, empty_best: 100, other_best: 140 },
      { exercise_name: 'never in an empty one', estimated_1rm: 70, empty_best: null, other_best: 60 },
    ]
    const asked: { sql: string; params: unknown[] }[] = []
    const adapter = Object.create(PostgresWorkoutRepository.prototype)
    Object.defineProperty(adapter, 'db', { value: {
      select: () => ({ from: () => ({ where: async () => rows.map(r => ({ exerciseName: r.exercise_name, estimated1rm: r.estimated_1rm })) }) }),
      execute: async (query: SQL) => { asked.push(new PgDialect().sqlToQuery(query)); return { rows } },
    } })
    expect([...await adapter.listPersonalRecords('u', { forPlan: true, exerciseNames: ['held by empty', 'only empty'] })]).toEqual(
      [['held by empty', 80], ['beaten by a program', 140], ['never in an empty one', 70]])
    // One query for all of them, over the lifts asked about only.
    expect(asked).toHaveLength(1)
    expect(asked[0].params).toEqual(expect.arrayContaining(['held by empty', 'only empty']))
    expect(asked[0].sql).toMatch(/"personal_records"\."exercise_name" in/i)
    expect((await adapter.listPersonalRecords('u')).get('held by empty')).toBe(125)
  })
})
