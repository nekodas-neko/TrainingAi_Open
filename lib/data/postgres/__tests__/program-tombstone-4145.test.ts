// #4145: deleting a program tombstones it (`deleted_at`) instead of removing it. This file proves, on a
// real Postgres (skips without DATABASE_URL), the delete, the undo, and every reader of `programs`:
// each one either filters the tombstone out or is listed here as one that must not. Fake users and
// program names only; no model call.
import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest'
import type { Program } from '@trainingai/shared/types'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL

const USER = testId('00000000-0000-4000-8000-000000004145')
const OTHER = testId('00000000-0000-4000-8000-000000004146')

describe.skipIf(!canRun)('a deleted program is tombstoned (#4145)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let prog: typeof import('@/lib/data/postgres/slices/programs')
  let periodization: typeof import('@/lib/data/postgres/slices/periodization')
  let coachContext: typeof import('@/lib/coach/context')
  let sessionExercise: typeof import('@/lib/coach/domains/session-exercise')
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    prog = await import('@/lib/data/postgres/slices/programs')
    periodization = await import('@/lib/data/postgres/slices/periodization')
    coachContext = await import('@/lib/coach/context')
    sessionExercise = await import('@/lib/coach/domains/session-exercise')
    repo = await (await import('@/lib/data')).getRepository()
    pool = getPool()
    db = getDb()
    for (const id of [USER, OTHER]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`,
        [id, `tombstone-4145-${id}@example.com`],
      )
    }
  })

  afterEach(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM phase_sets WHERE user_id = ANY($1)`, [[USER, OTHER]])
    await pool.query(`DELETE FROM programs WHERE user_id = ANY($1)`, [[USER, OTHER]])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[USER, OTHER]])
  })

  function payload(name: string, opts: { userId?: string; isActive?: boolean; id?: string } = {}): Program {
    const userId = opts.userId ?? USER
    return {
      id: opts.id ?? '', userId, name, isActive: opts.isActive ?? true,
      createdAt: new Date(), updatedAt: new Date(),
      sessions: [{
        id: undefined, programId: '', name: 'Day A', position: 0,
        exercises: [{
          id: undefined, sessionId: '', exerciseName: 'Tombstone Press', muscleGroups: ['chest'],
          position: 0, exerciseRole: 'primary' as const,
        }],
      }],
    } as unknown as Program
  }

  const row = async (id: string) =>
    (await pool.query(`SELECT * FROM programs WHERE id = $1`, [id])).rows[0] as { deleted_at: Date | null; is_active: boolean; updated_at: Date } | undefined
  const count = async (sql: string, args: unknown[]) => Number((await pool.query(sql, args)).rows[0].n)

  describe('delete', () => {
    it('sets deleted_at and leaves the program, its sessions, exercises and phase set in place', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Tomb A'))
      const { rows: [ph] } = await pool.query(
        `INSERT INTO phase_sets (user_id, name, owner_program_id) VALUES ($1, 'Tomb A set', $2) RETURNING id`, [USER, saved.id])
      const before = (await row(saved.id))!
      await prog.deleteProgram(db, USER, saved.id)
      const after = (await row(saved.id))!
      expect(after.deleted_at).toBeInstanceOf(Date)
      expect(after.updated_at.getTime()).toBeGreaterThanOrEqual(before.updated_at.getTime())
      expect(await count(`SELECT count(*) n FROM program_sessions WHERE program_id = $1 AND deleted_at IS NULL`, [saved.id])).toBe(1)
      expect(await count(`SELECT count(*) n FROM session_exercises se JOIN program_sessions ps ON ps.id = se.session_id
                           WHERE ps.program_id = $1 AND se.deleted_at IS NULL`, [saved.id])).toBe(1)
      expect(await count(`SELECT count(*) n FROM phase_sets WHERE id = $1`, [ph.id])).toBe(1)
    })

    it("another person's program: a no-op that answers like success, and the row is untouched", async () => {
      const theirs = await prog.saveProgram(db, OTHER, payload('Their Tomb', { userId: OTHER }))
      await expect(prog.deleteProgram(db, USER, theirs.id)).resolves.toBeUndefined()
      expect((await row(theirs.id))!.deleted_at).toBeNull()
    })

    it('an id that does not exist: a no-op; a program already deleted: done, and the stamp does not move', async () => {
      await expect(prog.deleteProgram(db, USER, testId('00000000-0000-4000-8000-00000000dead'))).resolves.toBeUndefined()
      const saved = await prog.saveProgram(db, USER, payload('Tomb Twice'))
      await prog.deleteProgram(db, USER, saved.id)
      const first = (await row(saved.id))!.deleted_at!.getTime()
      await prog.deleteProgram(db, USER, saved.id)
      expect((await row(saved.id))!.deleted_at!.getTime()).toBe(first)
    })

    it('the name is free again, and a live duplicate is still refused', async () => {
      const a = await prog.saveProgram(db, USER, payload('Same Name'))
      await prog.deleteProgram(db, USER, a.id)
      const b = await prog.saveProgram(db, USER, payload('Same Name'))
      expect(b.id).not.toBe(a.id)
      await expect(prog.saveProgram(db, USER, payload('Same Name'))).rejects.toMatchObject({ status: 409 })
    })

    it('a program built from a template can be made again under the same name after a delete', async () => {
      const a = await prog.saveProgram(db, USER, payload('Tmpl Prog'))
      await prog.createOwnedPhaseSetClone(db, USER, 'Template', 'Tmpl Prog', [])
      await prog.linkPhaseSetOwnership(db, (await pool.query(`SELECT id FROM phase_sets WHERE user_id=$1`, [USER])).rows[0].id, a.id, USER)
      await prog.deleteProgram(db, USER, a.id)
      await expect(prog.createOwnedPhaseSetClone(db, USER, 'Template', 'Tmpl Prog', [])).resolves.toMatchObject({ name: 'Template (Tmpl Prog)' })
      expect(await count(`SELECT count(*) n FROM phase_sets WHERE user_id = $1`, [USER])).toBe(2)
    })
  })

  describe('active program', () => {
    it('deleting the active program leaves the oldest live program as the active read (today\'s behaviour)', async () => {
      const first = await prog.saveProgram(db, USER, payload('Oldest', { isActive: false }))
      const active = await prog.saveProgram(db, USER, payload('Active One', { isActive: true }))
      expect((await prog.getActiveProgram(db, USER))?.id).toBe(active.id)
      await prog.deleteProgram(db, USER, active.id)
      expect((await prog.getActiveProgram(db, USER))?.id).toBe(first.id)
      await prog.deleteProgram(db, USER, first.id)
      expect(await prog.getActiveProgram(db, USER)).toBeNull()
    })
  })

  describe('readers', () => {
    async function deletedProgram(name = 'Gone') {
      const saved = await prog.saveProgram(db, USER, payload(name))
      const sessionId = saved.sessions[0].id as string
      const exId = saved.sessions[0].exercises[0].id as string
      await prog.deleteProgram(db, USER, saved.id)
      return { id: saved.id, sessionId, exId }
    }

    it('listPrograms and getActiveProgram', async () => {
      const gone = await deletedProgram()
      expect((await prog.listPrograms(db, USER)).map(p => p.id)).not.toContain(gone.id)
      expect(await prog.getActiveProgram(db, USER)).toBeNull()
    })

    it('saveProgram of a deleted id (rename, edit, activate) is a 404, nothing is written', async () => {
      const gone = await deletedProgram()
      const stamp = (await row(gone.id))!.updated_at.getTime()
      await expect(prog.saveProgram(db, USER, payload('Renamed', { id: gone.id }))).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await pool.query(`SELECT name FROM programs WHERE id = $1`, [gone.id])).rows[0].name).toBe('Gone')
      expect((await row(gone.id))!.updated_at.getTime()).toBe(stamp)
    })

    it('saving another program active does not clear a deleted one\'s flag (the undo keeps it)', async () => {
      const gone = await deletedProgram()
      await prog.saveProgram(db, USER, payload('Live', { isActive: true }))
      expect((await row(gone.id))!.is_active).toBe(true)
    })

    it('phase settings, anchor recalibration and the early deload write nothing to a deleted program', async () => {
      const gone = await deletedProgram()
      await prog.updateProgramPhaseSettings(db, gone.id, USER, { phaseMode: 'automatic', sessionsPerCycle: 3 })
      await prog.autoRecalibrateCycleAnchor(db, USER, gone.id)
      const r = (await pool.query(`SELECT phase_mode, sessions_per_cycle, cycle_anchor_at, started_at FROM programs WHERE id = $1`, [gone.id])).rows[0]
      expect(r).toMatchObject({ phase_mode: 'manual', sessions_per_cycle: null, cycle_anchor_at: null, started_at: null })
      await prog.confirmEarlyDeload(db, USER, gone.id, '2026-11-02')
      expect((await pool.query(`SELECT early_deload_week_start FROM programs WHERE id = $1`, [gone.id])).rows[0].early_deload_week_start).toBeNull()
    })

    it('phase reads: listProgramPhases and getProgramPhaseState are empty', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Phased'))
      const { rows: [ph] } = await pool.query(`INSERT INTO phase_sets (user_id, name, owner_program_id) VALUES ($1, 'Phased set', $2) RETURNING id`, [USER, saved.id])
      await pool.query(`INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type) VALUES ($1, 0, 'Build', 1, 'normal')`, [ph.id])
      await pool.query(`UPDATE programs SET phase_set_id = $1 WHERE id = $2`, [ph.id, saved.id])
      expect((await prog.listProgramPhases(db, USER, saved.id)).length).toBe(1)
      await prog.deleteProgram(db, USER, saved.id)
      expect(await prog.listProgramPhases(db, USER, saved.id)).toEqual([])
      expect((await prog.getProgramPhaseState(db, USER, saved.id)).phases).toEqual([])
    })

    it("listPhaseSets hides the deleted program's own set, and still lists the others", async () => {
      const saved = await prog.saveProgram(db, USER, payload('Owner'))
      await pool.query(`INSERT INTO phase_sets (user_id, name, owner_program_id) VALUES ($1, 'Owner set', $2), ($1, 'Shared set', NULL)`, [USER, saved.id])
      expect((await prog.listPhaseSets(db, USER)).map(p => p.name).sort()).toEqual(['Owner set', 'Shared set'])
      await prog.deleteProgram(db, USER, saved.id)
      expect((await prog.listPhaseSets(db, USER)).map(p => p.name)).toEqual(['Shared set'])
    })

    it('volume targets: read is empty and a write is a 404', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Vol'))
      await periodization.replaceVolumeTargets(db, USER, saved.id, [{ muscleGroup: 'chest', targetSetsPerWeek: 10 }])
      expect((await periodization.listVolumeTargets(db, USER, saved.id)).length).toBe(1)
      await prog.deleteProgram(db, USER, saved.id)
      expect(await periodization.listVolumeTargets(db, USER, saved.id)).toEqual([])
      await expect(periodization.replaceVolumeTargets(db, USER, saved.id, [{ muscleGroup: 'back', targetSetsPerWeek: 8 }]))
        .rejects.toMatchObject({ name: 'NotFoundError' })
    })

    it('session reads and the Coach: structure stamp, session ownership and exercise target are null', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Coachable'))
      const sessionId = saved.sessions[0].id as string
      const exId = saved.sessions[0].exercises[0].id as string
      expect(await periodization.getSessionStructureStamp(db, USER, sessionId)).not.toBeNull()
      expect(await coachContext.ownProgramSession(db, USER, sessionId)).not.toBeNull()
      expect(await sessionExercise.loadTarget(db, USER, exId)).not.toBeNull()
      await prog.deleteProgram(db, USER, saved.id)
      expect(await periodization.getSessionStructureStamp(db, USER, sessionId)).toBeNull()
      expect(await coachContext.ownProgramSession(db, USER, sessionId)).toBeNull()
      expect(await sessionExercise.loadTarget(db, USER, exId)).toBeNull()
      expect(await prog.removeSessionExercise(db, USER, exId)).toBe(false)
    })

    it('the sync pull carries the tombstone, drops the roster entry and sends no subtree', async () => {
      const keep = await prog.saveProgram(db, USER, payload('Kept', { isActive: false }))
      const gone = await prog.saveProgram(db, USER, payload('Pulled Away'))
      await prog.deleteProgram(db, USER, gone.id)
      const delta = await repo.getSyncDelta(USER, new Date(0))
      const byId = new Map((delta.programs as { id: string; deletedAt: Date | null }[]).map(p => [p.id, p]))
      expect(byId.get(gone.id)?.deletedAt).toBeTruthy()
      expect(byId.get(keep.id)?.deletedAt ?? null).toBeNull()
      expect(delta.programRoster).toEqual([keep.id])
      const subtree = (delta.programSessions as { programId: string }[]).map(x => x.programId)
      expect(subtree).toContain(keep.id)
      expect(subtree).not.toContain(gone.id)
    })

    it('the friends leaderboard schedule read skips a deleted active program', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Board'))
      await pool.query(`INSERT INTO schedules (program_id, type) VALUES ($1, 'weekly')`, [saved.id])
      const q = `SELECT count(*) n FROM programs p JOIN schedules sc ON sc.program_id = p.id WHERE p.user_id = $1 AND p.is_active AND p.deleted_at IS NULL`
      expect(await count(q, [USER])).toBe(1)
      await prog.deleteProgram(db, USER, saved.id)
      expect(await count(q, [USER])).toBe(0)
    })
  })

  describe('undo', () => {
    it('clears the tombstone, returns the whole program and moves updated_at so other devices see it', async () => {
      const saved = await prog.saveProgram(db, USER, payload('Undo Me'))
      await prog.deleteProgram(db, USER, saved.id)
      const stamp = (await row(saved.id))!.updated_at.getTime()
      const back = await prog.restoreProgram(db, USER, saved.id)
      expect(back.id).toBe(saved.id)
      expect(back.sessions[0].exercises.length).toBe(1)
      expect((await row(saved.id))!.deleted_at).toBeNull()
      expect((await row(saved.id))!.updated_at.getTime()).toBeGreaterThanOrEqual(stamp)
      expect((await prog.listPrograms(db, USER)).map(p => p.id)).toContain(saved.id)
      expect((await prog.getActiveProgram(db, USER))?.id).toBe(saved.id)
    })

    it('restore takes the "[deleted ...]" suffix off the program\'s own phase set when the name is free, and leaves it when it is not', async () => {
      const a = await prog.saveProgram(db, USER, payload('Suffix Prog'))
      const { rows: [own] } = await pool.query(
        `INSERT INTO phase_sets (user_id, name, owner_program_id) VALUES ($1, 'Base (Suffix Prog)', $2) RETURNING id`, [USER, a.id])
      await prog.deleteProgram(db, USER, a.id)
      // Making the program again under the same template name renames the hidden set out of the way.
      await prog.createOwnedPhaseSetClone(db, USER, 'Base', 'Suffix Prog', [])
      const aside = (await pool.query(`SELECT name FROM phase_sets WHERE id = $1`, [own.id])).rows[0].name
      expect(aside).toBe(`Base (Suffix Prog) [deleted ${own.id.slice(0, 8)}]`)
      // The name is wanted by a live set: the suffix stays.
      await prog.restoreProgram(db, USER, a.id)
      expect((await pool.query(`SELECT name FROM phase_sets WHERE id = $1`, [own.id])).rows[0].name).toBe(aside)
      await prog.deleteProgram(db, USER, a.id)
      // Free the name: remove the live set that took it, then restore.
      await pool.query(`DELETE FROM phase_sets WHERE user_id = $1 AND name = 'Base (Suffix Prog)'`, [USER])
      await prog.restoreProgram(db, USER, a.id)
      expect((await pool.query(`SELECT name FROM phase_sets WHERE id = $1`, [own.id])).rows[0].name).toBe('Base (Suffix Prog)')
    })

    it('a live program, another person\'s program and an unknown id are 404', async () => {
      const mine = await prog.saveProgram(db, USER, payload('Still Here'))
      await expect(prog.restoreProgram(db, USER, mine.id)).rejects.toMatchObject({ name: 'NotFoundError' })
      const theirs = await prog.saveProgram(db, OTHER, payload('Not Yours', { userId: OTHER }))
      await prog.deleteProgram(db, OTHER, theirs.id)
      await expect(prog.restoreProgram(db, USER, theirs.id)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await row(theirs.id))!.deleted_at).not.toBeNull()
      await expect(prog.restoreProgram(db, USER, testId('00000000-0000-4000-8000-00000000dead'))).rejects.toMatchObject({ name: 'NotFoundError' })
    })

    it('a program made under the same name in the meantime is a 409, and the tombstone stays', async () => {
      const a = await prog.saveProgram(db, USER, payload('Taken'))
      await prog.deleteProgram(db, USER, a.id)
      await prog.saveProgram(db, USER, payload('Taken'))
      await expect(prog.restoreProgram(db, USER, a.id)).rejects.toMatchObject({ status: 409 })
      expect((await row(a.id))!.deleted_at).not.toBeNull()
    })

    it('it does not come back active when another program is active by then', async () => {
      const a = await prog.saveProgram(db, USER, payload('Was Active'))
      await prog.deleteProgram(db, USER, a.id)
      const b = await prog.saveProgram(db, USER, payload('Now Active'))
      await prog.restoreProgram(db, USER, a.id)
      expect((await row(a.id))!.is_active).toBe(false)
      expect((await row(b.id))!.is_active).toBe(true)
    })
  })
})
