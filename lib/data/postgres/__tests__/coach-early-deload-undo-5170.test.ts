/**
 * #5170: an Undo of an early deload cleared today's workout mark although another program's early deload still
 * held for that day.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)
const NOON = new Date(dateStrMidnightInTz(TODAY, TZ).getTime() + 12 * 3_600_000)
const U = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('Undo of an early deload while another program has one (#5170)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    for (const id of [U, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `q5170-${id}@example.com`, TZ])
    }
  })

  const program = async (active: boolean, weekStart: string | null = null, owner = U, mode = 'automatic') => (await pool.query(
    `INSERT INTO programs (user_id, name, is_active, phase_mode, early_deload_week_start) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [owner, `Q5170 ${randomUUID()}`, active, mode, weekStart])).rows[0].id as string
  const activate = async (id: string) => {
    await pool.query(`UPDATE programs SET is_active = false WHERE user_id = $1`, [U])
    await pool.query(`UPDATE programs SET is_active = true WHERE id = $1`, [id])
  }
  const workout = async () => (await pool.query(
    `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Day',$2) RETURNING id`, [U, NOON])).rows[0].id as string
  const marked = async (id: string) => (await pool.query(`SELECT is_early_deload FROM workout_sessions WHERE id = $1`, [id])).rows[0].is_early_deload as boolean
  const start = async (programId: string) => {
    const changes = [{ id: 'c', field: 'deloadNow', from: false, to: true }]
    const res = await apply.applyCoachPatch(db, U, { domain: 'early_deload', targetId: programId, changes } as never, ['c'], TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const undo = async (changeId: string) => expect(await apply.undoCoachChange(db, U, changeId)).toMatchObject({ ok: true })

  /** A deload started on program A, today's workout marked by it. */
  const startedOnA = async () => {
    const a = await program(true)
    const w = await workout()
    const change = await start(a)
    expect(await marked(w)).toBe(true)
    return { a, w, change }
  }

  it('keeps the mark while another program’s deload covers the day, and clears it once that one is undone', async () => {
    const { w, change } = await startedOnA()
    const b = await program(false)
    await activate(b)
    const onB = await start(b)
    await undo(change)
    expect(await marked(w)).toBe(true)
    await undo(onB)
    // B recorded the workout as already marked by the time it started, and no deload covers the day now.
    expect(await marked(w)).toBe(false)
  })

  it('clears the mark with one program', async () => {
    const { w, change } = await startedOnA()
    await undo(change)
    expect(await marked(w)).toBe(false)
  })

  it('the other deload undone first: the mark stays until this one is undone too', async () => {
    const { w, change } = await startedOnA()
    const b = await program(false)
    await activate(b)
    const onB = await start(b)
    await undo(onB)
    expect(await marked(w)).toBe(true)
    await undo(change)
    expect(await marked(w)).toBe(false)
  })

  it.each([
    ['started six days ago', () => program(false, shiftDateStr(TODAY, -6)), true],
    ['ended, started seven days ago', () => program(false, shiftDateStr(TODAY, -7)), false],
    ['starting only tomorrow', () => program(false, shiftDateStr(TODAY, 1)), false],
    ['on a program since switched to manual', () => program(false, TODAY, U, 'manual'), false],
    ['belonging to another person', () => program(false, TODAY, OTHER), false],
    ['on a deleted program', async () => {
      const id = await program(false, TODAY)
      await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [id])
      return id
    }, false],
  ] as const)('another deload %s', async (_n, other, stays) => {
    const { w, change } = await startedOnA()
    await other()
    await undo(change)
    expect(await marked(w)).toBe(stays)
  })
})
