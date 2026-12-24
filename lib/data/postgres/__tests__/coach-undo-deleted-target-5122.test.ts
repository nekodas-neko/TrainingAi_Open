/**
 * #5122: Coach's Undo when the thing it changed was deleted by hand since. Undo wrote on the tombstone and
 * answered ok. Now an update is not found and writes nothing, a create is already undone and leaves the row
 * alone, and the weekly check-in treats a deleted injury as settled instead of refusing for good.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('Coach Undo on a target deleted by hand (#5122)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    repo = await (await import('@/lib/data')).getRepository()
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    for (const id of [U, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `q5122-${id}@example.com`, TZ])
    }
  })

  const log = async () => (await pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'left shoulder','mild','2026-11-01') RETURNING id`, [U])).rows[0].id as string
  const coach = async (extra: Record<string, unknown>[] = [], targetId: string | null = null) => {
    const changes = [{ id: 'm', field: 'muscleName', from: null, to: 'left shoulder' }, ...extra]
    const res = await apply.applyCoachPatch(db, U, { domain: 'injury', targetId, changes } as never, changes.map(c => c.id as string), TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const update = () => coach([{ id: 's', field: 'severity', from: null, to: 'severe' }])
  const rowOf = async (id: string) => (await pool.query(`SELECT * FROM injuries WHERE id = $1`, [id])).rows[0]
  const onlyId = async () => (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [U])).rows[0].id as string
  const undoneAt = async (changeId: string) => (await pool.query(`SELECT undone_at FROM coach_changes WHERE id = $1`, [changeId])).rows[0].undone_at
  const GONE = { ok: false, reason: 'not_found', targetGone: true }

  it('Undo of an update writes nothing on the deleted row, twice over', async () => {
    const id = await log()
    const change = await update()
    await repo.deleteInjury(id, U)
    const before = await rowOf(id)
    expect(await apply.undoCoachChange(db, U, change)).toEqual(GONE)
    expect(await apply.undoCoachChange(db, U, change)).toEqual(GONE)
    expect(await rowOf(id)).toEqual(before)
    expect(await undoneAt(change)).toBeNull()
  })

  it('Undo of a recovery writes nothing on the deleted row', async () => {
    const id = await log()
    const change = await coach([{ id: 'r', field: 'resolved', from: false, to: true }], id)
    await repo.deleteInjury(id, U)
    const before = await rowOf(id)
    expect(await apply.undoCoachChange(db, U, change)).toEqual(GONE)
    expect(await rowOf(id)).toEqual(before)
    expect(await undoneAt(change)).toBeNull()
  })

  it('Undo of a create answers ok, marks the change undone and leaves the row alone', async () => {
    const change = await coach()
    const id = await onlyId()
    await repo.deleteInjury(id, U)
    const before = await rowOf(id)
    expect(await apply.undoCoachChange(db, U, change)).toMatchObject({ ok: true })
    expect(await rowOf(id)).toEqual(before)
    expect(await undoneAt(change)).not.toBeNull()
    expect(await apply.undoCoachChange(db, U, change)).toMatchObject({ ok: false, reason: 'invalid', detail: 'Already undone' })
    expect(await rowOf(id)).toEqual(before)
  })

  it("another person's injury id is not found, live or deleted, and is not read as deleted", async () => {
    const theirs = (await pool.query(
      `INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'left shoulder','mild','2026-11-01') RETURNING id`, [OTHER])).rows[0].id
    const aim = async (before: Record<string, unknown>) => (await pool.query(
      `INSERT INTO coach_changes (user_id, domain, target_id, patch, accepted_ids, before_state, summary)
       VALUES ($1,'injury',$2,'{"changes":[]}','{}',$3,'x') RETURNING id`, [U, theirs, JSON.stringify(before)])).rows[0].id as string
    const changes = [await aim({ existed: false }), await aim({ existed: true, severity: 'severe' })]
    for (const deleted of [false, true]) {
      if (deleted) await repo.deleteInjury(theirs, OTHER)
      const before = await rowOf(theirs)
      for (const change of changes) {
        expect(await apply.undoCoachChange(db, U, change)).toStrictEqual({ ok: false, reason: 'not_found' })
      }
      expect(await rowOf(theirs)).toEqual(before)
    }
  })

  // The delete by hand holds the row, uncommitted, while the Undo arrives: the Undo reads the row as live,
  // waits on the write, and then has to see the delete.
  const racingDelete = async (id: string, change: string) => {
    const other = await pool.connect()
    try {
      await other.query('BEGIN')
      await other.query(`UPDATE injuries SET deleted_at = now(), updated_at = now() WHERE id = $1`, [id])
      const deleted = (await other.query(`SELECT * FROM injuries WHERE id = $1`, [id])).rows[0]
      const undo = apply.undoCoachChange(db, U, change)
      const pid = (await other.query('SELECT pg_backend_pid() AS p')).rows[0].p
      for (let i = 0; ; i++) {
        const waiting = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid])
        if (waiting.rows.length > 0) break
        if (i > 500) throw new Error('the Undo never waited on the delete')
        await new Promise(r => setTimeout(r, 5))
      }
      await other.query('COMMIT')
      return { result: await undo, deleted }
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
    }
  }

  it('an Undo of an update racing a delete by hand writes nothing', async () => {
    const id = await log()
    const change = await update()
    const { result, deleted } = await racingDelete(id, change)
    expect(result).toEqual(GONE)
    expect(await rowOf(id)).toEqual(deleted)
    expect(await undoneAt(change)).toBeNull()
  })

  it('an Undo of a create racing a delete by hand leaves the delete as it was made', async () => {
    const change = await coach()
    const id = await onlyId()
    const { result, deleted } = await racingDelete(id, change)
    expect(result).toMatchObject({ ok: true })
    expect(await rowOf(id)).toEqual(deleted)
    expect(await undoneAt(change)).not.toBeNull()
  })

  it('Undo of an early deload leaves a workout deleted since as it is', async () => {
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Q5122','automatic',true) RETURNING id`, [U])).rows[0].id
    const workout = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, is_early_deload, deleted_at) VALUES ($1,'Day',now(),true,now()) RETURNING id`, [U])).rows[0].id
    const before = (await pool.query(`SELECT * FROM workout_sessions WHERE id = $1`, [workout])).rows[0]
    const { earlyDeloadHandler } = await import('@/lib/coach/domains/early-deload')
    expect(await earlyDeloadHandler(TODAY, TZ).undo(db, U, program, { earlyDeloadWeekStart: null, sessionIds: [workout], wasFlagged: false })).toEqual({ ok: true })
    expect((await pool.query(`SELECT * FROM workout_sessions WHERE id = $1`, [workout])).rows[0]).toEqual(before)
  })

  it('Undo of a removal is refused when the program was deleted since', async () => {
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Q5122','automatic',true) RETURNING id`, [U])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [program])).rows[0].id
    const exercise = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1,'Q5122 Fly',0) RETURNING id`, [session])).rows[0].id
    const changes = [{ id: 'x', field: 'removed', from: false, to: true }]
    const res = await apply.applyCoachPatch(db, U, { domain: 'session_exercise', targetId: exercise, changes } as never, ['x'], TODAY, TZ) as { ok: true; changeId: string }
    expect(res).toMatchObject({ ok: true })
    await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [program])
    const before = (await pool.query(`SELECT * FROM session_exercises WHERE id = $1`, [exercise])).rows[0]
    expect(await apply.undoCoachChange(db, U, res.changeId)).toMatchObject({ ok: false, reason: 'invalid' })
    expect((await pool.query(`SELECT * FROM session_exercises WHERE id = $1`, [exercise])).rows[0]).toEqual(before)
    expect(await undoneAt(res.changeId)).toBeNull()
  })
})
