/**
 * #5196 changes automatic programs only. Every number and phase a manual or AI-planned program reads is
 * written out here; the file passes unchanged on the code from before #5196.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { fixture, noon, TODAY, TZ } from '@/lib/__tests__/helpers/program-fixture-5196'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
holdClockAtMiddayOf(TODAY, TZ)
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))

describe.skipIf(!canRun).each(['manual', 'ai_dynamic'])('a %s program reads the same as before #5196', mode => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: import('@/lib/data/repository').WorkoutRepository
  let make: ReturnType<typeof fixture>
  let p: { id: string; sessions: string[] }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepository()
    make = fixture(pool, U)
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await make.user()
    // A phase set and an old anchor, so any branch that read phases for this kind of program would show.
    const set = await make.phaseSet([['Build', 'normal', 1], ['Deload', 'deload', 1]])
    p = await make.program({ mode, set, perCycle: 4 })
    await pool.query(`UPDATE programs SET cycle_anchor_at = $2 WHERE id = $1`, [p.id, noon(30)])
    const other = await make.program({ name: 'Other', active: false, mode: 'manual', sessions: ['Push'] })
    await make.workout(other.sessions[0], 'Push', 9)
    await make.workout(null, 'Push', 7)
    await make.workout(p.sessions[0], 'Push', 4)
    await make.workout(p.sessions[1], 'Pull', 2)
  })

  const get = async (route: { GET: (req: never) => Promise<Response> }, url: string) =>
    (await route.GET(new NextRequest(`http://t${url}`) as never)).json()
  const texts = (preview: { consequences: { text: string }[] }) => preview.consequences.map(c => c.text)

  it('the More tile, the Health summary, the Workout tab and the next session', async () => {
    expect(await get(await import('@/app/api/program-week/route'), '/api/program-week'))
      .toEqual({ mode: 'tenure', weeksRunning: 0, programName: 'Block' })
    expect(await get(await import('@/app/api/weights-summary/route'), '/api/weights-summary'))
      .toMatchObject({ phaseName: null, cycleLabel: null })
    expect(await get(await import('@/app/api/workout-data/route'), '/api/workout-data?tab=meta'))
      .toMatchObject({ phaseStatus: null, perSessionPhaseStatus: [] })
    const next = await repo.getNextSession(U, TZ)
    expect(next).not.toHaveProperty('upNextSessionId')
    expect(next.session!.id).toBe(p.sessions[0])
  })

  it('the Coach’s previews still count every workout since the anchor', async () => {
    expect(await repo.countSessionsSinceStart(U, p.id)).toBe(4)
    const { programPhaseHandler } = await import('@/lib/coach/domains/program-phase')
    const phase = await programPhaseHandler.preview(db, U, { domain: 'program_phase', targetId: p.id, changes: [{ id: 'c', field: 'sessionsPerCycle', from: 4, to: 8 }] } as never)
    expect(texts(phase)).toContain('Moves you back from cycle 2 to cycle 1 — you lose 1 cycle of progress toward your next deload')
    if (mode !== 'ai_dynamic') return
    const { handlerFor } = await import('@/lib/coach/apply')
    const deload = await handlerFor('early_deload', TODAY, TZ).preview(db, U, { domain: 'early_deload', targetId: p.id, changes: [{ id: 'c', field: 'deloadNow', from: false, to: true }] } as never)
    expect(texts(deload)).toContain('You are 0 of 4 sessions into this cycle — the deload starts 4 sessions early')
  })

  it('a logged set stores no phase', async () => {
    const core = await import('@trainingai/shared/workout/log-exercise-core')
    const workoutSessionId = randomUUID()
    await core.logExerciseWithRepo(repo, U, {
      sessionName: 'Push', sessionId: p.sessions[0], exercise: 'Push lift', workoutSessionId, localDate: shiftDateStr(TODAY, -1),
      exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [40], sets: 1, reps: [8],
      workoutStartedAt: noon(1).getTime(), muscleGroups: ['chest'],
    } as never, TZ)
    const { rows } = await pool.query(`SELECT phase_id, phase_type, is_early_deload FROM workout_sessions WHERE id = $1`, [workoutSessionId])
    expect(rows[0]).toEqual({ phase_id: null, phase_type: null, is_early_deload: false })
  })
})
