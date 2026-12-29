/**
 * #4411: every Coach domain but the lift preference wrote its change and then, in a second step,
 * recorded it in `coach_changes`. When the second step failed the change was in effect with no history
 * row: no Undo, and missing from History. The write and its record are now one transaction, so a
 * failed record leaves nothing written, and the same request can be sent again.
 *
 * The record's insert is made to fail by a trigger that exists only for this test user.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const FN = 'q4411_history_fails'

describe.skipIf(!canRun)('a Coach change and its history row land together (#4411)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  const ids = { program: '', exercise: '', injury: '', phaseSet: '' }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    await pool.query(`INSERT INTO exercise_library (name, muscles) VALUES ('Q4411 History Row', '[{"muscle":"back","role":"main"}]'::jsonb), ('Q4411 History Pulldown', '[{"muscle":"back","role":"main"}]'::jsonb) ON CONFLICT (name) DO NOTHING`)
  })
  afterAll(async () => {
    if (!pool) return
    await pool.query(`DROP TRIGGER IF EXISTS ${FN} ON coach_changes`)
    await pool.query(`DROP FUNCTION IF EXISTS ${FN}()`)
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name LIKE 'Q4411 History %'`)
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,8000)`, [U, `q4411-history-${U}@example.com`, TZ])
    const program = ids.program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, sessions_per_cycle) VALUES ($1,'History','automatic',true,4) RETURNING id`, [U])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [program])).rows[0].id
    ids.exercise = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,'Q4411 History Row',0,'secondary') RETURNING id`, [session])).rows[0].id
    ids.injury = (await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'right knee','mild',$2) RETURNING id`, [U, TODAY])).rows[0].id
    ids.phaseSet = (await pool.query(`INSERT INTO phase_sets (user_id, name) VALUES ($1,'Q4411 History Set') RETURNING id`, [U])).rows[0].id
  })
  afterEach(async () => {
    await pool.query(`DROP TRIGGER IF EXISTS ${FN} ON coach_changes`)
  })

  const failHistory = async () => {
    await pool.query(`CREATE OR REPLACE FUNCTION ${FN}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.user_id = '${U}'::uuid THEN RAISE EXCEPTION 'history insert refused (test)'; END IF; RETURN NEW; END $$`)
    await pool.query(`CREATE TRIGGER ${FN} BEFORE INSERT ON coach_changes FOR EACH ROW EXECUTE FUNCTION ${FN}()`)
  }
  // #5301: an automatic program refuses sessions per cycle; the early deload needs an automatic one.
  const manualProgram = () => pool.query(`UPDATE programs SET phase_mode = 'manual' WHERE id = $1`, [ids.program])
  const one = async (sql: string, params: unknown[] = [U]) => (await pool.query(sql, params)).rows[0]

  const cases: { name: string; patch: () => Record<string, unknown>; value: () => Promise<unknown>; start: unknown; wrote: unknown }[] = [
    { name: 'session_exercise swap',
      patch: () => ({ domain: 'session_exercise', targetId: ids.exercise, changes: [{ id: 'a', field: 'exerciseName', from: 'Q4411 History Row', to: 'Q4411 History Pulldown' }] }),
      value: async () => (await one(`SELECT exercise_name AS v FROM session_exercises WHERE id = $1`, [ids.exercise])).v,
      start: 'Q4411 History Row', wrote: 'Q4411 History Pulldown' },
    { name: 'session_exercise removal',
      patch: () => ({ domain: 'session_exercise', targetId: ids.exercise, changes: [{ id: 'a', field: 'removed', from: false, to: true }] }),
      value: async () => (await one(`SELECT deleted_at IS NOT NULL AS v FROM session_exercises WHERE id = $1`, [ids.exercise])).v,
      start: false, wrote: true },
    { name: 'nutrition_targets',
      patch: () => ({ domain: 'nutrition_targets', targetId: null, changes: [{ id: 'a', field: 'calories', from: null, to: 2400 }] }),
      value: async () => (await one(`SELECT calories AS v FROM nutrition_targets WHERE user_id = $1`))?.v ?? null,
      start: null, wrote: 2400 },
    { name: 'user_goals',
      patch: () => ({ domain: 'user_goals', targetId: null, changes: [{ id: 'a', field: 'stepsGoal', from: 8000, to: 9000 }] }),
      value: async () => (await one(`SELECT steps_goal AS v FROM users WHERE id = $1`)).v,
      start: 8000, wrote: 9000 },
    { name: 'injury create',
      patch: () => ({ domain: 'injury', targetId: null, changes: [{ id: 'a', field: 'muscleName', from: null, to: 'left wrist' }] }),
      value: async () => (await one(`SELECT count(*)::int AS v FROM injuries WHERE user_id = $1 AND muscle_name = 'left wrist'`)).v,
      start: 0, wrote: 1 },
    { name: 'injury recovered',
      patch: () => ({ domain: 'injury', targetId: ids.injury, changes: [{ id: 'a', field: 'resolved', from: false, to: true }] }),
      value: async () => (await one(`SELECT resolved_date IS NOT NULL AS v FROM injuries WHERE id = $1`, [ids.injury])).v,
      start: false, wrote: true },
    { name: 'program_phase',
      patch: () => ({ domain: 'program_phase', targetId: ids.program, changes: [{ id: 'a', field: 'sessionsPerCycle', from: 4, to: 6 }] }),
      value: async () => (await one(`SELECT sessions_per_cycle AS v FROM programs WHERE user_id = $1`)).v,
      start: 4, wrote: 6 },
    { name: 'early_deload',
      patch: () => ({ domain: 'early_deload', targetId: ids.program, changes: [{ id: 'a', field: 'deloadNow', from: false, to: true }] }),
      value: async () => (await one(`SELECT early_deload_week_start IS NOT NULL AS v FROM programs WHERE user_id = $1`)).v,
      start: false, wrote: true },
  ]

  it.each(cases)('$name: a history insert that fails leaves nothing written, and the retry lands with its record', async c => {
    if (c.name === 'program_phase') await manualProgram()
    const send = () => apply.applyCoachPatch(db, U, c.patch() as never, ['a'], TODAY, TZ)
    expect(await c.value()).toBe(c.start)

    await failHistory()
    await expect(send()).rejects.toThrow()
    expect(await c.value(), 'the change is not in effect').toBe(c.start)
    expect((await one(`SELECT count(*)::int AS n FROM coach_changes WHERE user_id = $1`)).n).toBe(0)

    await pool.query(`DROP TRIGGER IF EXISTS ${FN} ON coach_changes`)
    const retry = await send()
    expect(retry).toMatchObject({ ok: true })
    expect(await c.value()).toBe(c.wrote)
    expect((await one(`SELECT count(*)::int AS n FROM coach_changes WHERE user_id = $1`)).n).toBe(1)
  })

  it('a refusal after the domain has written leaves nothing behind either (an unowned phase set)', async () => {
    const stranger = (await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3) RETURNING id`, [randomUUID(), `q4411-other-${U}@example.com`, TZ])).rows[0].id
    try {
      const foreign = (await pool.query(`INSERT INTO phase_sets (user_id, name) VALUES ($1,'Q4411 Foreign') RETURNING id`, [stranger])).rows[0].id
      const result = await apply.applyCoachPatch(db, U, { domain: 'program_phase', targetId: ids.program, changes: [{ id: 'a', field: 'phaseSetId', from: null, to: foreign }] } as never, ['a'], TODAY, TZ)
      expect(result).toMatchObject({ ok: false, reason: 'invalid' })
      expect((await one(`SELECT count(*)::int AS n FROM coach_changes WHERE user_id = $1`)).n).toBe(0)
    } finally {
      await pool.query(`DELETE FROM users WHERE id = $1`, [stranger])
    }
  })

  it('an account deletion holding the user row and then wanting the program does not deadlock with an apply (user row first)', async () => {
    await manualProgram()
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [U])
      const applying = apply.applyCoachPatch(db, U, cases[6].patch() as never, ['a'], TODAY, TZ)
      await new Promise(r => setTimeout(r, 400))
      // What the deletion does next: its programs, with the user row held.
      await holder.query(`SELECT id FROM programs WHERE user_id = $1 FOR NO KEY UPDATE`, [U])
      await holder.query('COMMIT')
      // The apply waited at the user row, so the deletion's program lock was free: no cycle, and the apply lands.
      expect(await applying).toMatchObject({ ok: true })
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })

  it('the history row is stamped when the change is written, not when its transaction began, so Undo order follows write order', async () => {
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('coach_apply:user_goals'), hashtext($1))`, [U])
      // The apply starts its transaction now and waits behind the lock.
      const applying = apply.applyCoachPatch(db, U, cases[3].patch() as never, ['a'], TODAY, TZ)
      await new Promise(r => setTimeout(r, 400))
      const released = (await holder.query(`SELECT clock_timestamp() AS t`)).rows[0].t as Date
      await holder.query('COMMIT')
      expect(await applying).toMatchObject({ ok: true })
      const stamped = (await one(`SELECT applied_at AS t FROM coach_changes WHERE user_id = $1`)).t as Date
      // Stamped at its transaction's start it would predate the release by the whole wait.
      expect(stamped.getTime()).toBeGreaterThanOrEqual(released.getTime())
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })

  it('a lock that cannot be had in time is still refused as busy, with nothing written', async () => {
    const { lockWait } = await import('@/lib/coach/lock-wait')
    const was = lockWait.ms
    lockWait.ms = 150
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('coach_apply:user_goals'), hashtext($1))`, [U])
      const result = await apply.applyCoachPatch(db, U, cases[3].patch() as never, ['a'], TODAY, TZ)
      expect(result).toEqual({ ok: false, reason: 'busy' })
      expect(await cases[3].value()).toBe(8000)
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
      lockWait.ms = was
    }
  })
})
