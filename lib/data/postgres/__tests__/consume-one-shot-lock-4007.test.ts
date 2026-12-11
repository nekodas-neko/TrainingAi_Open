/**
 * #4007: a workout log that uses up a lift's one-off takes the per-user lift lock first
 * (docs/lift-write-lock-order.md), so a one-off spent while another session's plan is being stored
 * cannot stay in that plan.
 *
 * Two connections, gated. Connection X plays the generation's store: it takes the lift lock, reads the
 * preference (the one-off is still there), and writes a plan that carries the step, but has not
 * committed. The log's consume starts meanwhile.
 *   - with the lock: the consume waits behind X, then runs; its restate scan runs after X committed and
 *     finds the plan, so the plan ends without the step;
 *   - without it (`main` before this change): the consume clears the preference at once, its scan sees
 *     no committed plan, and X then commits a plan that still carries the spent step.
 * Real Postgres (skips without DATABASE_URL); 0 model requests; made-up names only.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import { ddlLockForTimedSteps } from './test-ddl-lock'

const canRun = !!process.env.DATABASE_URL
// Fresh per run, so a second run beside this one shares no rows (#4192).
const USER = randomUUID()
const LIFT = `R4007 Lock Row ${USER.slice(0, 8)}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe.skipIf(!canRun)('a log that uses up a one-off takes the lift lock (#4007)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let lockWait: typeof import('@/lib/coach/lock-wait').lockWait
  let programSession: string
  const enterTimedStep = ddlLockForTimedSteps(() => pool)
  const setAt = new Date('2026-11-20T01:02:03.456Z')

  const stamped = () => ({
    exercises: [{ name: LIFT, sets: 3, reps: 8, liftPreference: { loadStep: 'lighter', oneShotSetAt: setAt.toISOString() } }],
  })
  const plan = async () => (await pool.query(
    `SELECT prescription FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [USER, programSession])).rows[0].prescription
  const pref = async () => (await pool.query(
    `SELECT one_shot_set_at, next_load_step FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`, [USER, LIFT])).rows[0]

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ lockWait } = await import('@/lib/coach/lock-wait'))
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    pool = getPool()
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [USER, `lock-${USER}@example.com`])
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Lock 4007','ai_dynamic',true,'strength') RETURNING id`, [USER])).rows[0].id
    programSession = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Lock Upper',0) RETURNING id`, [program])).rows[0].id
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, sessions_in_phase, baseline_complete, prescription_status)
       VALUES ($1,$2,'accumulation',2,true,'consumed')`, [USER, programSession])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM exercise_preferences WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const reset = async () => {
    await pool.query(`DELETE FROM exercise_preferences WHERE user_id = $1`, [USER])
    await pool.query(
      `INSERT INTO exercise_preferences (id, user_id, exercise_name, next_load_step, one_shot_set_at, source) VALUES ($1,$2,$3,'lighter',$4,'coach')`,
      [randomUUID(), USER, LIFT, setAt])
    await pool.query(`UPDATE session_periodization SET prescription = NULL WHERE user_id = $1`, [USER])
  }

  it('waits behind a store that holds the lift lock, then clears the step the store wrote', async () => {
    await reset()
    const x = await pool.connect()
    try {
      await x.query('BEGIN')
      await x.query(`SELECT pg_advisory_xact_lock(hashtext('lift_writes:user'), hashtext($1))`, [USER])
      // The store's re-read: the one-off is still there. It then writes the plan it made with the step.
      expect((await x.query(`SELECT 1 FROM exercise_preferences WHERE user_id = $1 AND one_shot_set_at IS NOT NULL`, [USER])).rowCount).toBe(1)
      await x.query(`UPDATE session_periodization SET prescription = $3::jsonb WHERE user_id = $1 AND program_session_id = $2`,
        [USER, programSession, JSON.stringify(stamped())])

      let settled = false
      const consume = repo.consumeLiftOneShot(USER, LIFT, setAt).then(v => { settled = true; return v })
      await sleep(500)
      expect(settled).toBe(false)
      expect((await pref()).one_shot_set_at).not.toBeNull()

      await x.query('COMMIT')
      expect(await consume).toBe(true)
    } finally {
      x.release()
    }
    expect((await pref()).one_shot_set_at).toBeNull()
    expect(JSON.stringify(await plan())).not.toContain('oneShotSetAt')
    expect((await plan()).exercises[0].liftPreference).toBeUndefined()
  })

  it('past the lock wait it gives up with nothing written, and the one-off stays for the next log', async () => {
    await reset()
    await enterTimedStep() // #4193
    const saved = lockWait.ms
    lockWait.ms = 200
    const x = await pool.connect()
    try {
      await x.query('BEGIN')
      await x.query(`SELECT pg_advisory_xact_lock(hashtext('lift_writes:user'), hashtext($1))`, [USER])
      const err = await repo.consumeLiftOneShot(USER, LIFT, setAt).then(() => null, (e: unknown) => e as { code?: string; cause?: { code?: string } })
      expect(err?.cause?.code ?? err?.code).toBe('55P03')
      await x.query('ROLLBACK')
    } finally {
      lockWait.ms = saved
      x.release()
    }
    expect((await pref()).one_shot_set_at).not.toBeNull()
    expect(await repo.consumeLiftOneShot(USER, LIFT, setAt)).toBe(true)
  })

  it('with the lock free it consumes at once, once', async () => {
    await reset()
    expect(await repo.consumeLiftOneShot(USER, LIFT, setAt)).toBe(true)
    expect(await repo.consumeLiftOneShot(USER, LIFT, setAt)).toBe(false)
  })
})
