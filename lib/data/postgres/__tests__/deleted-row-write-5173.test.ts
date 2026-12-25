/**
 * #5173: a set edit and a blood-panel save that arrived while the account (or just the row) was being deleted
 * failed with a TypeError. Both answer "not found" now.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { isNotFoundError } from '@trainingai/shared/errors'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()

describe.skipIf(!canRun)('a write whose row was deleted meanwhile answers not found (#5173)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let edit: typeof import('@/lib/workout/exercise-log-edits-core').editExerciseLogWithRepo

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepository()
    ;({ editExerciseLogWithRepo: edit } = await import('@/lib/workout/exercise-log-edits-core'))
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'x')`, [U, `q5173-${U}@example.com`])
  })

  const DELETIONS = {
    account: ['DELETE FROM users WHERE id = $1', U],
  } as const

  const seedLog = async () => {
    const ws = (await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Day',now()) RETURNING id`, [U])).rows[0].id as string
    const log = (await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at) VALUES ($1,'Made-up Press',now()) RETURNING id`, [ws])).rows[0].id as string
    await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,1,40,8)`, [log])
    return log
  }

  it.each([
    ['the account', (): [string, string] => [...DELETIONS.account]],
    ['only the log', (log: string): [string, string] => ['DELETE FROM exercise_logs WHERE id = $1', log]],
  ])('a set edit, %s deleted as it starts', async (_n, deletion) => {
    const log = await seedLog()
    const send = pool.query.bind(pool)
    // Deleted between the ownership read and the read of the log itself.
    const spy = vi.spyOn(pool, 'query').mockImplementationOnce((async (text: string, values: unknown[]) => {
      const owned = await send(text, values)
      const [sql, id] = deletion(log)
      await send(sql, [id])
      return owned
    }) as never)
    try {
      await expect(edit(repo, U, { exerciseLogId: log, weights: [45], reps: [5] })).resolves.toEqual({ found: false, superseded: false })
    } finally {
      spy.mockRestore()
    }
  })

  const panel = {
    collectedOn: '2026-01-05', datePrecision: 'day' as const, labName: null, source: 'manual' as const,
    analytes: [{ analyteKey: 'q', label: 'Q', unit: 'u', valueNum: 1, valueOperator: null, refLow: null, refHigh: null, flagText: null }],
  }

  /** `save` started against an uncommitted deletion, which commits once the save is waiting on it. */
  const whileDeleting = async (sql: string, id: string, save: () => Promise<unknown>) => {
    const deletion = await pool.connect()
    try {
      await deletion.query('BEGIN')
      if (sql.includes('FROM users')) await deletion.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [id])
      await deletion.query(sql, [id])
      const saved = save().then(() => null, (e: unknown) => e)
      await vi.waitFor(async () => {
        const { rows: [r] } = await pool.query(`SELECT count(*)::int n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
        expect(r.n).toBeGreaterThan(0)
      })
      await deletion.query('COMMIT')
      return await saved
    } finally {
      await deletion.query('ROLLBACK')
      deletion.release()
    }
  }

  it.each(['the account', 'only the panel'])('saving an existing blood panel, %s deleted as it starts', async what => {
    const { id } = await repo.saveBloodPanel(U, panel)
    const [sql, target] = what === 'the account' ? DELETIONS.account : ['DELETE FROM blood_panels WHERE id = $1', id]
    const error = await whileDeleting(sql, target, () => repo.saveBloodPanel(U, panel))
    expect(isNotFoundError(error), String(error)).toBe(true)
  })

  it('saving a new blood panel for a deleted account', async () => {
    const error = await whileDeleting(...DELETIONS.account, () => repo.saveBloodPanel(U, panel))
    expect(isNotFoundError(error), String(error)).toBe(true)
  })
})
