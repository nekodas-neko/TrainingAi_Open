/**
 * #5164: the two program changes (phase settings, early deload) compared an Undo with the ACTIVE program, not
 * the one the change was made to. With another program active, a deleted target answered "undo the later change
 * first", and an inactive one was judged by another program's settings.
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

const STALE = 'This change is no longer the one in effect — undo the later change first'
const DELETED = 'This program was deleted, so the change cannot be undone'

describe.skipIf(!canRun)('Coach Undo on a change to a program that is not the active one (#5164)', () => {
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
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `q5164-${id}@example.com`, TZ])
    }
  })

  const program = async (over: { owner?: string; active?: boolean; cycle?: number; mode?: string; deload?: string | null; anchored?: boolean } = {}) =>
    (await pool.query(
      `INSERT INTO programs (user_id, name, is_active, sessions_per_cycle, phase_mode, early_deload_week_start, started_at, cycle_anchor_at)
       VALUES ($1,$6,$2,$3,$4,$5,$7::timestamptz::date,$7::timestamptz) RETURNING id`,
      [over.owner ?? U, over.active ?? true, over.cycle ?? 4, over.mode ?? 'automatic', over.deload ?? null, `Q5164 ${randomUUID()}`, over.anchored === false ? null : '2026-01-01T00:00:00Z'])).rows[0].id as string
  const activate = async (id: string) => {
    await pool.query(`UPDATE programs SET is_active = false WHERE user_id = $1`, [U])
    await pool.query(`UPDATE programs SET is_active = true WHERE id = $1`, [id])
  }
  const row = async (id: string) => (await pool.query(
    `SELECT is_active, sessions_per_cycle, phase_mode, early_deload_week_start::text AS deload, cycle_anchor_at, updated_at FROM programs WHERE id = $1`, [id])).rows[0]
  const change = async (domain: string, targetId: string, field: string, from: unknown, to: unknown) => {
    const changes = [{ id: 'c', field, from, to }]
    const res = await apply.applyCoachPatch(db, U, { domain, targetId, changes } as never, ['c'], TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const undo = async (changeId: string) => {
    const res = await apply.undoCoachChange(db, U, changeId)
    if (res.ok) return 'undone'
    return (await import('@/lib/coach/undo-answer')).undoRefusalText(res as never)
  }

  // What each domain changes, and the value another program holds that the change never made.
  const DOMAINS = [
    { domain: 'program_phase', field: 'sessionsPerCycle', from: 4, to: 6, other: { cycle: 9 }, column: 'sessions_per_cycle', before: 4, later: `sessions_per_cycle = 7` },
    { domain: 'early_deload', field: 'deloadNow', from: false, to: true, other: {}, column: 'deload', before: null, later: `early_deload_week_start = NULL` },
  ] as const

  describe.each(DOMAINS)('$domain', d => {
    const made = async () => {
      // #5301: an automatic program refuses sessions per cycle; the early deload needs one.
      const target = await program({ mode: d.domain === 'program_phase' ? 'manual' : 'automatic' })
      return { target, changeId: await change(d.domain, target, d.field, d.from, d.to) }
    }

    it('on a program no longer active, puts that program back and leaves the active one alone', async () => {
      const { target, changeId } = await made()
      const active = await program({ active: false, ...d.other })
      await activate(active)
      const before = await row(active)
      expect(await undo(changeId)).toBe('undone')
      expect((await row(target))[d.column]).toBe(d.before)
      expect(await row(active)).toEqual(before)
    })

    it('on the active program, leaves an inactive one alone', async () => {
      const inactive = await program({ active: false, ...d.other })
      const { target, changeId } = await made()
      const before = await row(inactive)
      expect(await undo(changeId)).toBe('undone')
      expect((await row(target))[d.column]).toBe(d.before)
      expect(await row(inactive)).toEqual(before)
    })

    it('on an inactive program changed since, is refused and writes nothing', async () => {
      const { target, changeId } = await made()
      // The active program holds exactly what the change wrote: it must not stand in for the target.
      const active = await program({ active: false, cycle: 6, deload: TODAY })
      await activate(active)
      await pool.query(`UPDATE programs SET ${d.later} WHERE id = $1`, [target])
      const before = [await row(target), await row(active)]
      expect(await undo(changeId)).toBe(STALE)
      expect([await row(target), await row(active)]).toEqual(before)
    })

    it('on a deleted program with another active, says it was deleted', async () => {
      const { target, changeId } = await made()
      const active = await program({ active: false, ...d.other })
      await activate(active)
      await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [target])
      const before = await row(active)
      expect(await undo(changeId)).toBe(DELETED)
      expect(await row(active)).toEqual(before)
    })

    it('aimed at another account’s program, reads and writes nothing of theirs', async () => {
      const theirs = await program({ owner: OTHER, cycle: 6, deload: TODAY })
      await program()
      const changeId = (await pool.query(
        `INSERT INTO coach_changes (user_id, domain, target_id, patch, accepted_ids, before_state, summary)
         VALUES ($1,$2,$3,$4,'{c}',$5,'x') RETURNING id`,
        [U, d.domain, theirs, JSON.stringify({ changes: [{ id: 'c', field: d.field, from: d.from, to: d.to }] }),
          JSON.stringify({ sessionsPerCycle: 4, earlyDeloadWeekStart: null, sessionIds: [] })])).rows[0].id
      const before = await row(theirs)
      expect(await undo(changeId)).toBe(DELETED)
      expect(await row(theirs)).toEqual(before)
    })
  })

  it('a phase Undo on an inactive program also puts its cycle anchor back', async () => {
    const target = await program({ mode: 'manual', anchored: false })
    expect((await row(target)).cycle_anchor_at).toBeNull()
    const changeId = await change('program_phase', target, 'phaseMode', 'manual', 'automatic')
    expect((await row(target)).cycle_anchor_at).not.toBeNull()
    await activate(await program({ active: false }))
    expect(await undo(changeId)).toBe('undone')
    expect((await row(target)).cycle_anchor_at).toBeNull()
  })
})
