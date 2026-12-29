import { describe, it, expect } from 'vitest'
import type { CoachPatch } from '@/lib/coach/patch'
import type { Program } from '@trainingai/shared/types/program'

// #4329: a Coach reorder into an occupied slot, undo of a removal after a program save, a program body with no
// sessions, and the per-phase session counts. Real rows, one transaction rolled back at the end (#4295).
// Needs DATABASE_URL.
const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000000043c1'
const PROGRAM = '00000000-0000-4000-8000-0000000043c2'
const SESSION = '00000000-0000-4000-8000-0000000043c3'
const ROLLBACK = new Error('rollback')
const NAMES = ['Squat', 'Bench', 'Row', 'Curl']
const idOf = (i: number) => `00000000-0000-4000-8000-0000000043d${i}`

type Db = Parameters<typeof import('@/lib/coach/domains/session-exercise').sessionExerciseHandler.apply>[0]

async function inRolledBackTx(body: (db: Db, run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<void>) {
  const { getDb } = await import('@/lib/data/postgres/client')
  const { sql } = await import('drizzle-orm')
  await getDb().transaction(async tx => {
    const db = tx as unknown as Db
    await tx.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${USER}, 'reorder-4329@example.com', 'x', 'Australia/Brisbane')`)
    await tx.execute(sql`INSERT INTO programs (id, user_id, name, is_active) VALUES (${PROGRAM}, ${USER}, 'Reorder test', false)`)
    await tx.execute(sql`INSERT INTO program_sessions (id, program_id, name, position) VALUES (${SESSION}, ${PROGRAM}, 'Pull', 0)`)
    for (let i = 0; i < NAMES.length; i++) {
      await tx.execute(sql`INSERT INTO session_exercises (id, session_id, exercise_name, position) VALUES (${idOf(i)}, ${SESSION}, ${NAMES[i]}, ${i})`)
    }
    const run = async (text: string, params: unknown[] = []) => {
      return tx.execute(sql.raw(text.replace(/\$(\d+)/g, (_, n) => `'${String(params[Number(n) - 1]).replace(/'/g, "''")}'`))) as unknown as { rows: Record<string, unknown>[] }
    }
    await body(db, run)
    throw ROLLBACK
  }).catch(err => { if (err !== ROLLBACK) throw err })
}

const move = (id: string, from: number, to: number): CoachPatch => ({
  domain: 'session_exercise', targetId: id, changes: [{ id: 'c1', field: 'position', from, to }],
})

async function order(run: Parameters<Parameters<typeof inRolledBackTx>[0]>[1]) {
  const { rows } = await run(`SELECT exercise_name FROM session_exercises WHERE session_id = '${SESSION}' AND deleted_at IS NULL ORDER BY position`)
  return rows.map(r => r.exercise_name)
}

describe.skipIf(!canRun)('Coach reorder (#4329)', () => {
  it('moves 3 → 1 into an occupied slot, shifts the rows between, and undoes it', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    await inRolledBackTx(async (db, run) => {
      const patch = move(idOf(3), 3, 1)
      const applied = await h.apply(db, USER, patch, patch.changes)
      expect(applied.ok).toBe(true)
      if (!applied.ok) return
      expect(await order(run)).toEqual(['Squat', 'Curl', 'Bench', 'Row'])
      expect((await h.undo(db, USER, idOf(3), applied.beforeState)).ok).toBe(true)
      expect(await order(run)).toEqual(NAMES)
    })
  })

  it('a reorder and its undo each move the program\'s updated_at, so other devices pull the new order', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    await inRolledBackTx(async (db, run) => {
      const stamp = async () => (await run(`SELECT updated_at > '2020-01-02' AS moved FROM programs WHERE id = '${PROGRAM}'`)).rows[0].moved
      await run(`UPDATE programs SET updated_at = '2020-01-01' WHERE id = '${PROGRAM}'`)
      const patch = move(idOf(3), 3, 1)
      const applied = await h.apply(db, USER, patch, patch.changes)
      if (!applied.ok) throw new Error('apply refused')
      expect(await stamp()).toBe(true)
      await run(`UPDATE programs SET updated_at = '2020-01-01' WHERE id = '${PROGRAM}'`)
      expect((await h.undo(db, USER, idOf(3), applied.beforeState)).ok).toBe(true)
      expect(await stamp()).toBe(true)
    })
  })

  it('moves 0 → 3, and undoes it', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    await inRolledBackTx(async (db, run) => {
      const patch = move(idOf(0), 0, 3)
      const applied = await h.apply(db, USER, patch, patch.changes)
      expect(applied.ok).toBe(true)
      if (!applied.ok) return
      expect(await order(run)).toEqual(['Bench', 'Row', 'Curl', 'Squat'])
      expect((await h.undo(db, USER, idOf(0), applied.beforeState)).ok).toBe(true)
      expect(await order(run)).toEqual(NAMES)
    })
  })

  it('refuses a position outside the session, in preview and apply', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    await inRolledBackTx(async (db, run) => {
      for (const to of [4, -1, 1.5]) {
        const patch = move(idOf(1), 1, to)
        const preview = await h.preview(db, USER, patch)
        expect(preview.refusal).toBeTruthy()
        const applied = await h.apply(db, USER, patch, patch.changes)
        expect(applied).toMatchObject({ ok: false, reason: 'invalid' })
      }
      expect(await order(run)).toEqual(NAMES)
    })
  })

  it('undoes a removal into a slot a later reorder took, instead of colliding', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    await inRolledBackTx(async (db, run) => {
      const removal: CoachPatch = { domain: 'session_exercise', targetId: idOf(1), changes: [{ id: 'c1', field: 'removed', from: false, to: true }] }
      const removed = await h.apply(db, USER, removal, removal.changes)
      expect(removed.ok).toBe(true)
      if (!removed.ok) return
      const patch = move(idOf(3), 3, 1)
      expect((await h.apply(db, USER, patch, patch.changes)).ok).toBe(true)
      expect((await h.undo(db, USER, idOf(1), removed.beforeState)).ok).toBe(true)
      expect(await order(run)).toEqual(['Squat', 'Bench', 'Curl', 'Row'])
    })
  })

  it('refuses to undo a removal once a program save has replaced the session', async () => {
    const { sessionExerciseHandler: h } = await import('@/lib/coach/domains/session-exercise')
    const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
    await inRolledBackTx(async (db, run) => {
      const removal: CoachPatch = { domain: 'session_exercise', targetId: idOf(1), changes: [{ id: 'c1', field: 'removed', from: false, to: true }] }
      const removed = await h.apply(db, USER, removal, removal.changes)
      expect(removed.ok).toBe(true)
      if (!removed.ok) return
      await saveProgram(db, USER, {
        id: PROGRAM, userId: USER, name: 'Reorder test', isActive: false, createdAt: new Date(), updatedAt: new Date(),
        sessions: [{ id: SESSION, programId: PROGRAM, name: 'Pull', position: 0, exercises: [
          { exerciseName: 'Squat', muscleGroups: [], position: 0 },
        ] }],
      } as unknown as Program)
      const undone = await h.undo(db, USER, idOf(1), removed.beforeState)
      expect(undone).toMatchObject({ ok: false, reason: 'invalid' })
      expect(JSON.stringify(undone)).toContain('edited since')
      expect(await order(run)).toEqual(['Squat'])
    })
  })
})

describe.skipIf(!canRun)('program save with no sessions (#4329)', () => {
  it('does not throw on a body without sessions, exercises or muscle groups', async () => {
    const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
    await inRolledBackTx(async (db) => {
      await expect(saveProgram(db, USER, { id: '', userId: '', name: 'Empty', isActive: false, createdAt: new Date(), updatedAt: new Date() } as unknown as Program)).resolves.toBeTruthy()
      await expect(saveProgram(db, USER, {
        id: PROGRAM, userId: '', name: 'Reorder test', isActive: false, createdAt: new Date(), updatedAt: new Date(),
        sessions: [{ id: SESSION, programId: PROGRAM, name: 'Pull', position: 0 }],
      } as unknown as Program)).resolves.toBeTruthy()
    })
  })
})

describe('session counts (#4329)', () => {
  it('counts a workout logged against a removed session under the new session of the same name', async () => {
    const { foldSessionCounts } = await import('@/lib/data/postgres/slices/programs')
    const { programSessionFor } = await import('@trainingai/shared/workout/session-identity')
    const live = [{ id: 'new-pull', name: 'Pull' }, { id: 'push-id', name: 'Push' }]
    const groups = [
      { sessionId: 'old-pull', sessionName: 'pull', count: 2 },
      { sessionId: 'push-id', sessionName: 'push', count: 1 },
      { sessionId: null, sessionName: 'pull', count: 1 },
    ]
    const removed = new Set(['old-pull'])
    const counts = foldSessionCounts(live, removed, groups)
    expect(counts.get('new-pull')).toBe(3)
    expect(counts.get('push-id')).toBe(1)
    // The same answer rotation gives, row by row.
    for (const g of groups) {
      expect(programSessionFor({ programSessionId: g.sessionId, sessionName: g.sessionName }, live, removed)).toBeDefined()
    }
  })
})
