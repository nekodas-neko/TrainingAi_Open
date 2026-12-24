/**
 * #5156: Coach history offered an Undo on a change whose target had been deleted, and the tap could only be
 * refused. The history read now carries `undoGone` on such a row, with the sentence the tap answers with,
 * worked out on each read so a target that comes back offers Undo again.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const OTHER = randomUUID()

const STALE = 'This change is no longer the one in effect — undo the later change first'
const PROGRAM = 'This program was deleted, so the change cannot be undone'
const REMOVAL = 'This exercise is no longer in your program, so the removal cannot be undone'
const OVERWRITTEN = 'The program has been edited since, so this removal can no longer be undone'
const TRAINED = "You've trained since this change — undoing it now would disagree with a session you've already done."

describe.skipIf(!canRun)('Coach history on a change whose target was deleted (#5156)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let threads: typeof import('@/lib/coach/threads')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    threads = await import('@/lib/coach/threads')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    for (const id of [U, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `q5156-${id}@example.com`, TZ])
    }
  })

  const id1 = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0].id as string
  const injury = (muscle = 'left shoulder') => id1(
    `INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,$2,'mild','2026-11-01') RETURNING id`, [U, muscle])
  const program = async (owner = U) => {
    const id = await id1(`INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Q5156','automatic',true) RETURNING id`, [owner])
    const session = await id1(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [id])
    const slot = await id1(`INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1,'Q5156 Fly',0) RETURNING id`, [session])
    return { id, session, slot }
  }
  const record = (domain: string, targetId: string, before: Record<string, unknown>) => id1(
    `INSERT INTO coach_changes (user_id, domain, target_id, patch, accepted_ids, before_state, summary)
     VALUES ($1,$2,$3,'{"changes":[]}','{}',$4,'x') RETURNING id`, [U, domain, targetId, JSON.stringify(before)])
  const remove = async (slot: string) => {
    const changes = [{ id: 'x', field: 'removed', from: false, to: true }]
    const res = await apply.applyCoachPatch(db, U, { domain: 'session_exercise', targetId: slot, changes } as never, ['x'], TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const gone = async (changeId: string) =>
    (await threads.listAppliedChanges(db, U)).find(c => c.id === changeId)!.undoGone
  const setDeleted = (table: string, id: string, deleted: boolean) =>
    pool.query(`UPDATE ${table} SET deleted_at = ${deleted ? 'now()' : 'NULL'} WHERE id = $1`, [id])
  /** What the tap itself answers. */
  const tap = async (changeId: string) => {
    const res = await apply.undoCoachChange(db, U, changeId)
    expect(res.ok).toBe(false)
    return (await import('@/lib/coach/undo-answer')).undoRefusalText(res as never)
  }

  it('an injury update or recovery says Not found; a create keeps its Undo', async () => {
    const id = await injury()
    const update = await record('injury', id, { existed: true, severity: 'mild' })
    const create = await record('injury', id, { existed: false })
    expect(await gone(update)).toBeUndefined()
    await setDeleted('injuries', id, true)
    expect(await gone(update)).toBe('Not found')
    expect(await gone(update)).toBe(await tap(update))
    expect(await gone(create)).toBeUndefined()
    await setDeleted('injuries', id, false)
    expect(await gone(update)).toBeUndefined()
  })

  it('a removal keeps its Undo until the program goes, and gets it back with the program', async () => {
    const p = await program()
    const change = await remove(p.slot)
    expect(await gone(change)).toBeUndefined()
    await setDeleted('programs', p.id, true)
    expect(await gone(change)).toBe(REMOVAL)
    expect(await tap(change)).toBe(REMOVAL)
    await setDeleted('programs', p.id, false)
    expect(await gone(change)).toBeUndefined()
    await pool.query(`DELETE FROM session_exercises WHERE id = $1`, [p.slot])
    expect(await gone(change)).toBe(OVERWRITTEN)
    expect(await tap(change)).toBe(OVERWRITTEN)
  })

  it('an edit of a removed exercise says Not found', async () => {
    const p = await program()
    const change = await record('session_exercise', p.slot, { styleId: null })
    expect(await gone(change)).toBeUndefined()
    await setDeleted('session_exercises', p.slot, true)
    expect(await gone(change)).toBe('Not found')
    expect(await tap(change)).toBe('Not found')
  })

  it.each([['program_phase', { sessionsPerCycle: null }], ['early_deload', { earlyDeloadWeekStart: null }]])(
    'a %s change says the program was deleted, until it is restored', async (domain, before) => {
      const p = await program()
      const change = await record(domain, p.id, before)
      expect(await gone(change)).toBeUndefined()
      await setDeleted('programs', p.id, true)
      expect(await gone(change)).toBe(PROGRAM)
      expect(await tap(change)).toBe(PROGRAM)
      await setDeleted('programs', p.id, false)
      expect(await gone(change)).toBeUndefined()
    })

  it('a cleared lift preference says it is no longer in effect', async () => {
    const pref = await id1(
      `INSERT INTO exercise_preferences (user_id, exercise_name, rep_min, rep_max, source) VALUES ($1,'Q5156 Fly',8,10,'coach') RETURNING id`, [U])
    const after = { repMin: 8, repMax: 10, restSec: null, nextLoadStep: null, setsDelta: null, deletedAt: null, oneShotSetAt: null }
    const change = await record('lift_preference', pref, { preferenceId: pref, before: null, after, plans: [] })
    expect(await gone(change)).toBeUndefined()
    await setDeleted('exercise_preferences', pref, true)
    expect(await gone(change)).toBe(STALE)
    expect(await tap(change)).toBe(STALE)
  })

  it('says what the tap would where there has been training since', async () => {
    const id = await injury()
    const change = await record('injury', id, { existed: true, severity: 'mild' })
    await setDeleted('injuries', id, true)
    await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Day', now() + interval '1 minute')`, [U])
    expect(await gone(change)).toBe(TRAINED)
  })

  it('leaves an undone change, and a target in another account, alone', async () => {
    const id = await injury()
    const undone = await record('injury', id, { existed: true })
    await pool.query(`UPDATE coach_changes SET undone_at = now() WHERE id = $1`, [undone])
    await setDeleted('injuries', id, true)
    const theirs = await program(OTHER)
    await setDeleted('session_exercises', theirs.slot, true)
    const aimed = await record('session_exercise', theirs.slot, { styleId: null })
    expect(await gone(undone)).toBeUndefined()
    expect(await gone(aimed)).toBeUndefined()
  })

  it('reads once per domain, however many rows the page has', async () => {
    const p = await program()
    await record('session_exercise', p.slot, { styleId: null })
    await record('injury', await injury(), { existed: true })
    const reads = async () => {
      const spy = vi.spyOn(pool, 'query')
      await threads.listAppliedChanges(db, U)
      const n = spy.mock.calls.length
      spy.mockRestore()
      return n
    }
    const few = await reads()
    for (const muscle of ['right shoulder', 'left knee']) await record('injury', await injury(muscle), { existed: true })
    await record('session_exercise', p.slot, { styleId: null })
    expect(few).toBeGreaterThan(0)
    expect(await reads()).toBe(few)
  })
})
