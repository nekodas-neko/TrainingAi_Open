/**
 * #5170: an Undo of an early deload cleared today's workout mark although another program's early deload still
 * held for that day. #5181: ending one did the same.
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
  let consequences: typeof import('@/lib/coach/consequences')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    consequences = await import('@/lib/coach/consequences')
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
  const workout = async (at = NOON, programId: string | null = null) => {
    const session = programId && (await pool.query(
      `INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [programId])).rows[0].id
    return (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at) VALUES ($1,$2,'Day',$3) RETURNING id`,
      [U, session, at])).rows[0].id as string
  }
  const marked = async (id: string) => (await pool.query(`SELECT is_early_deload FROM workout_sessions WHERE id = $1`, [id])).rows[0].is_early_deload as boolean
  const start = (programId: string) => change(programId, true)
  const end = (programId: string) => change(programId, false)
  const change = async (programId: string, to: boolean) => {
    const changes = [{ id: 'c', field: 'deloadNow', from: !to, to }]
    const res = await apply.applyCoachPatch(db, U, { domain: 'early_deload', targetId: programId, changes } as never, ['c'], TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const undo = async (changeId: string) => expect(await apply.undoCoachChange(db, U, changeId)).toMatchObject({ ok: true })

  /** A deload started on program A, today's workout marked by it. */
  const startedOnA = async (at = NOON) => {
    const a = await program(true)
    const w = await workout(at)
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
    // No deload covers the day now.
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

  // Another program's week holds a mark only where it could have set it.
  const sixDaysAgo = shiftDateStr(TODAY, -6)
  it.each([
    ['started today', TODAY, U, 'automatic', false, true],
    ['started today, AI-planned', TODAY, U, 'ai_dynamic', false, true],
    ['started three days ago, the workout not its own', shiftDateStr(TODAY, -3), U, 'automatic', false, false],
    ['started six days ago, the workout its own', sixDaysAgo, U, 'automatic', true, true],
    ['started six days ago, AI-planned, the workout its own', sixDaysAgo, U, 'ai_dynamic', true, false],
    ['ended, started seven days ago', shiftDateStr(TODAY, -7), U, 'automatic', true, false],
    ['starting only tomorrow', shiftDateStr(TODAY, 1), U, 'automatic', true, false],
    ['on a program since switched to manual', TODAY, U, 'manual', true, false],
    ['belonging to another person', TODAY, OTHER, 'automatic', false, false],
  ] as const)('another deload %s', async (_n, weekStart, owner, mode, ownWorkout, stays) => {
    const a = await program(true)
    const b = await program(false, weekStart, owner, mode)
    const w = await workout(NOON, ownWorkout ? b : null)
    const startedA = await start(a)
    await undo(startedA)
    expect(await marked(w)).toBe(stays)
  })

  it('another deload on a deleted program holds nothing', async () => {
    const { w, change: startedA } = await startedOnA()
    const b = await program(false, TODAY)
    await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [b])
    await undo(startedA)
    expect(await marked(w)).toBe(false)
  })

  it('takes the workout’s day in the person’s timezone', async () => {
    // 08:00 in Brisbane is the evening before in UTC.
    const { w, change: startedA } = await startedOnA(new Date(dateStrMidnightInTz(TODAY, TZ).getTime() + 8 * 3_600_000))
    await program(false, TODAY)
    await undo(startedA)
    expect(await marked(w)).toBe(true)
  })

  it('#5181: ending a deload keeps the mark another program’s holds, and Undo of that end leaves it marked', async () => {
    const { w } = await startedOnA()
    const b = await program(false)
    await activate(b)
    await start(b)
    const endedB = await end(b)
    expect(await marked(w)).toBe(true)
    await undo(endedB)
    expect(await marked(w)).toBe(true)
  })

  it('#5181: the card counts only the workouts that ending will unmark', async () => {
    const { a } = await startedOnA()
    const b = await program(false, TODAY)
    const text = async () => (await consequences.previewPatch(db, U,
      { domain: 'early_deload', targetId: a, changes: [{ id: 'c', field: 'deloadNow', from: true, to: false }] } as never, TODAY, TZ))
      .consequences.map(c => c.text).join(' | ')
    expect(await text()).not.toContain('toward your cycle')
    await pool.query(`UPDATE programs SET early_deload_week_start = NULL WHERE id = $1`, [b])
    expect(await text()).toContain('1 session logged today count toward your cycle again')
  })

  it('#5181: ending with one program unmarks, and Undo marks again even where another program now holds the day', async () => {
    const { a, w } = await startedOnA()
    const ended = await end(a)
    expect(await marked(w)).toBe(false)
    await program(false, TODAY)
    await undo(ended)
    expect(await marked(w)).toBe(true)
  })
})
