import { describe, it, expect } from 'vitest'

// #4308: the Coach's periodisation change goes through the app's own writer (cycle anchor included) and
// its preview counts sessions the way the app does. Real rows, one transaction rolled back at the end
// (the #4295 pattern). Made-up names and numbers. Needs DATABASE_URL.
const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000000043a1'
const PROGRAM = '00000000-0000-4000-8000-0000000043a2'
const SET_A = '00000000-0000-4000-8000-0000000043a3'
const SET_B = '00000000-0000-4000-8000-0000000043a4'
const ROLLBACK = new Error('rollback')

async function inRolledBackTx(body: (tx: import('@/lib/coach/domains/types').Db, h: typeof import('@/lib/coach/domains/program-phase')['programPhaseHandler'], q: (text: string, ...v: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<void>) {
  const { getDb } = await import('@/lib/data/postgres/client')
  const { sql } = await import('drizzle-orm')
  const { programPhaseHandler } = await import('@/lib/coach/domains/program-phase')
  await getDb().transaction(async tx => {
    const q = async (text: string, ...v: unknown[]) => {
      // `$n` placeholders, reusable, through drizzle's sql tag
      const chunks = text.split(/(\$\d+)/).map(p => (/^\$\d+$/.test(p) ? sql`${v[Number(p.slice(1)) - 1]}` : sql.raw(p)))
      return (await tx.execute(sql.join(chunks, sql``))).rows as Record<string, unknown>[]
    }
    await q(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'phase-4308@example.com', 'x', 'Australia/Brisbane')`, USER)
    await q(`INSERT INTO phase_sets (id, user_id, name) VALUES ($1, $2, 'Block A'), ($3, $2, 'Block B')`, SET_A, USER, SET_B)
    await q(`INSERT INTO program_phases (phase_set_id, position, name, duration_cycles) VALUES ($1, 0, 'Build', 2), ($1, 1, 'Peak', 1), ($2, 0, 'Build', 3), ($2, 1, 'Peak', 1)`, SET_A, SET_B)
    await body(tx as unknown as import('@/lib/coach/domains/types').Db, programPhaseHandler, q)
    throw ROLLBACK
  }).catch(err => { if (err !== ROLLBACK) throw err })
}

const change = (field: string, from: unknown, to: unknown) => ({ id: field, field, from, to }) as never
// #5149: a proposal names the program it was drawn for.
const patch = (changes: never[]) => ({ domain: 'program_phase', targetId: PROGRAM, changes }) as never

describe.skipIf(!canRun)('Coach periodisation change (#4308)', () => {
  it('manual to automatic anchors the cycle like the app, and undo puts it back', async () => {
    await inRolledBackTx(async (tx, h, q) => {
      await q(`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle) VALUES ($1, $2, 'Iron Block', true, 'manual', $3, 4)`, PROGRAM, USER, SET_A)
      const changes = [change('phaseMode', 'manual', 'automatic')]
      const applied = await h.apply(tx, USER, patch(changes), changes)
      expect(applied.ok).toBe(true)
      const [row] = await q(`SELECT phase_mode, started_at, cycle_anchor_at FROM programs WHERE id = $1`, PROGRAM)
      expect(row.phase_mode).toBe('automatic')
      expect(row.started_at).not.toBeNull()
      expect(row.cycle_anchor_at).not.toBeNull()

      if (!applied.ok) return
      expect(applied.beforeState).toMatchObject({ phaseMode: 'manual', startedAt: null, cycleAnchorAt: null })
      await h.undo(tx, USER, PROGRAM, applied.beforeState)
      const [back] = await q(`SELECT phase_mode, started_at, cycle_anchor_at FROM programs WHERE id = $1`, PROGRAM)
      expect(back).toEqual({ phase_mode: 'manual', started_at: null, cycle_anchor_at: null })
    })
  })

  it('a different phase set on an automatic program re-anchors, and undo restores the old anchor', async () => {
    await inRolledBackTx(async (tx, h, q) => {
      const oldAnchor = '2026-01-01T00:00:00.000Z'
      await q(`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at, cycle_anchor_at) VALUES ($1, $2, 'Iron Block', true, 'automatic', $3, 4, '2026-01-01', $4)`, PROGRAM, USER, SET_A, oldAnchor)
      // Five live sessions; block B is 4 sessions x 4 cycles = 16, so the new position is session 5 of 16.
      for (let i = 0; i < 5; i++) {
        await q(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Push', $2)`, USER, new Date(Date.UTC(2026, 10, 1 + i, 2)))
      }
      const changes = [change('phaseSetId', SET_A, SET_B)]
      const applied = await h.apply(tx, USER, patch(changes), changes)
      expect(applied.ok).toBe(true)
      const [row] = await q(`SELECT phase_set_id, cycle_anchor_at FROM programs WHERE id = $1`, PROGRAM)
      expect(row.phase_set_id).toBe(SET_B)
      expect(new Date(row.cycle_anchor_at as string).toISOString()).not.toBe(oldAnchor)
      if (!applied.ok) return
      expect(applied.beforeState).toMatchObject({ phaseSetId: SET_A, cycleAnchorAt: oldAnchor })
      await h.undo(tx, USER, PROGRAM, applied.beforeState)
      const [back] = await q(`SELECT phase_set_id, cycle_anchor_at, started_at FROM programs WHERE id = $1`, PROGRAM)
      expect(back.phase_set_id).toBe(SET_A)
      expect(new Date(back.cycle_anchor_at as string).toISOString()).toBe(oldAnchor)
      expect(String(back.started_at)).toContain('2026')
    })
  })

  it('undo leaves a newer anchor alone when the program was re-anchored after the change', async () => {
    await inRolledBackTx(async (tx, h, q) => {
      const oldAnchor = '2026-01-01T00:00:00.000Z'
      const laterAnchor = '2026-11-20T00:00:00.000Z'
      await q(`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at, cycle_anchor_at) VALUES ($1, $2, 'Iron Block', true, 'automatic', $3, 4, '2026-01-01', $4)`, PROGRAM, USER, SET_A, oldAnchor)
      const changes = [change('phaseSetId', SET_A, SET_B)]
      const applied = await h.apply(tx, USER, patch(changes), changes)
      if (!applied.ok) throw new Error('apply refused')
      // The program screen re-anchors after the Coach's change; that is newer than the change.
      await q(`UPDATE programs SET cycle_anchor_at = $1 WHERE id = $2`, laterAnchor, PROGRAM)
      await h.undo(tx, USER, PROGRAM, applied.beforeState)
      const [back] = await q(`SELECT phase_set_id, cycle_anchor_at FROM programs WHERE id = $1`, PROGRAM)
      expect(back.phase_set_id).toBe(SET_A)
      expect(new Date(back.cycle_anchor_at as string).toISOString()).toBe(laterAnchor)
    })
  })

  it('a change that does not move the anchor records no anchor to restore', async () => {
    await inRolledBackTx(async (tx, h, q) => {
      await q(`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at, cycle_anchor_at) VALUES ($1, $2, 'Iron Block', true, 'automatic', $3, 4, '2026-01-01', '2026-01-01T00:00:00Z')`, PROGRAM, USER, SET_A)
      const changes = [change('sessionsPerCycle', 4, 5)]
      const applied = await h.apply(tx, USER, patch(changes), changes)
      if (!applied.ok) throw new Error('apply refused')
      expect(Object.keys(applied.beforeState)).toEqual(['sessionsPerCycle'])
    })
  })

  // A manual program: an automatic one reports no cycle move at all (#5196, program-own-workouts-5196).
  it('the preview counts sessions since the anchor, not deleted, early-deload or older rows', async () => {
    await inRolledBackTx(async (tx, h, q) => {
      await q(`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at, cycle_anchor_at) VALUES ($1, $2, 'Iron Block', true, 'manual', $3, 4, '2026-10-01', '2026-10-01T00:00:00Z')`, PROGRAM, USER, SET_A)
      const add = (day: number, extra = '') => q(`INSERT INTO workout_sessions (user_id, session_name, started_at${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ($1, 'Pull', $2${extra ? ', ' + extra.split('=')[1] : ''})`, USER, new Date(Date.UTC(2026, 9, day, 2)))
      for (const d of [5, 6, 7, 8, 9, 10]) await add(d)          // 6 live since the anchor
      await add(11, 'deleted_at=now()'); await add(12, 'deleted_at=now()')
      await add(13, 'is_early_deload=true'); await add(14, 'is_early_deload=true')
      for (const d of [20, 21, 22]) await q(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Pull', $2)`, USER, new Date(Date.UTC(2026, 8, d, 2)))   // before the anchor

      const state = await h.currentState(tx, USER, PROGRAM)
      expect(state?.loggedSessions).toBe(6)

      const changes = [change('sessionsPerCycle', 4, 8)]
      const out = await h.preview(tx, USER, patch(changes))
      // 6 sessions: cycle 2 of 4-session cycles, cycle 1 of 8-session cycles.
      expect(out.consequences.map(c => c.text)).toContain('Moves you back from cycle 2 to cycle 1 — you lose 1 cycle of progress toward your next deload')
    })
  })
})
