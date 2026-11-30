// #4007 review nit: the Coach's lift-preference `prepare` asks which sessions hold the lift only for an AI-dynamic program,
// the only one whose stored plans an apply restates and re-costs. A manual or automatic program's apply runs one query less.
// Made-up user, lift and numbers; real Postgres, no model.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const U = testId('00000000-0000-4000-8000-0000000040a7')
const LIFT = 'Prepare Row 4007'

describe.skipIf(!canRun)('the lift-preference prepare asks which sessions hold the lift only on the AI plan (#4007)', () => {
  let ai: string, manual: string
  let getDb: () => ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let pool: import('pg').Pool

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    getDb = client.getDb
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'prepare-4007@example.com','x','UTC')`, [U])
    const seed = async (mode: string) => {
      const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,$3,false,'strength') RETURNING id`, [U, `P ${mode}`, mode])).rows[0].id
      const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [program])).rows[0].id
      return (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'secondary') RETURNING id`, [session, LIFT])).rows[0].id as string
    }
    ai = await seed('ai_dynamic')
    manual = await seed('manual')
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })

  /** Run `prepare` on a db whose `selectDistinct` is counted (the `holding` query is the only one that uses it). */
  async function prepareCounting(targetId: string) {
    const { liftPreferenceHandler } = await import('@/lib/coach/domains/lift-preference')
    const real = getDb()
    let distinct = 0
    const db = new Proxy(real, { get(t, k, r) { if (k === 'selectDistinct') { distinct++ } return Reflect.get(t, k, r) } }) as typeof real
    const handler = liftPreferenceHandler(async () => ({
      getLastRealOneRmBatch: async () => new Map(), getExerciseEstimates: async () => [], listPersonalRecords: async () => new Map(),
      getSetTimingRows: async () => [], getExerciseMuscleAssignments: async () => ({}),
    }) as never)
    const prepared = await handler.prepare!(db as never, U, { domain: 'lift_preference', targetId, changes: [] } as never)
    return { distinct, prepared }
  }

  it('an AI-dynamic program asks, and prepares its figures', async () => {
    const out = await prepareCounting(ai)
    expect(out.distinct).toBe(1)
    expect(out.prepared).not.toBeNull()
  })

  it('a manual program does not ask, and prepares the same basis with no figures', async () => {
    const out = await prepareCounting(manual)
    expect(out.distinct).toBe(0)
    expect(out.prepared).toMatchObject({ exerciseName: LIFT, figures: null })
  })
})
