// #5365: a program keeps the block length it was given. A copy of the app that does not know the field
// leaves it alone, null clears it, and a Coach change of phase set replaces it and can be undone.
// Needs DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const USER = '00000000-0000-4000-8000-000000005365'
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('a program’s block length (#5365)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let POST: (req: NextRequest) => Promise<Response>

  const post = (program: Record<string, unknown>) =>
    POST(new Request('http://x/api/workout-templates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ program }),
    }) as NextRequest)
  const base = {
    name: 'Made-up plan', isActive: true, phaseMode: 'ai_dynamic',
    sessions: [{ name: 'Upper', position: 0, exercises: [{ exerciseName: 'Bench press', position: 0, muscleGroups: ['chest'] }] }],
  }
  const make = async (extra: Record<string, unknown> = {}) => {
    const res = await post({ ...base, ...extra })
    expect(res.status).toBe(200)
    return (await res.json()).program.id as string
  }
  const stored = async () => (await repo.getActiveProgram(USER))!.blockWeeks

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepository()
    POST = (await import('@/app/api/workout-templates/route')).POST
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER, `block-weeks-${USER}@example.com`])
  }, 60_000)
  const clear = async () => {
    await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM phase_sets WHERE user_id = $1`, [USER])
  }
  beforeEach(clear)
  afterAll(clear)

  it('is saved, and is automatic when none is sent', async () => {
    await make({ blockWeeks: 8 })
    expect(await stored()).toBe(8)
    await clear()
    await make()
    expect(await stored()).toBeUndefined()
  })

  it('is kept by a save that leaves it out, changed by one that names it, cleared by null', async () => {
    const id = await make({ blockWeeks: 8 })
    expect((await post({ ...base, id, name: 'Renamed' })).status).toBe(200)
    expect(await stored()).toBe(8)
    expect((await post({ ...base, id, blockWeeks: 12 })).status).toBe(200)
    expect(await stored()).toBe(12)
    expect((await post({ ...base, id, blockWeeks: null })).status).toBe(200)
    expect(await stored()).toBeUndefined()
  })

  it.each([3, 15, 8.5])('refuses a length of %s', async blockWeeks => {
    expect((await post({ ...base, blockWeeks })).status).toBe(400)
  })

  const coach = async () => {
    const { programPhaseHandler } = await import('@/lib/coach/domains/program-phase')
    const { getDb } = await import('@/lib/data/postgres/client')
    const set = await repo.createPhaseSet(USER, 'Made-up set', [{ position: 0, name: 'Build', durationCycles: 5, phaseType: 'normal' }])
    const db = getDb() as unknown as import('@/lib/coach/domains/types').Db
    const change = { id: 'c', field: 'phaseSetId', from: null, to: set.id } as never
    return { h: programPhaseHandler, db, patchFor: (id: string) => ({ domain: 'program_phase', targetId: id, changes: [change] }) as never, change }
  }

  it('is replaced by a phase set the Coach puts on the program, and comes back on undo', async () => {
    const id = await make({ blockWeeks: 8 })
    const { h, db, patchFor, change } = await coach()
    const shown = await h.preview(db, USER, patchFor(id))
    expect(shown.consequences.map(c => c.text)).toContain('Replaces your 8-week block length with that model’s own phases')
    const applied = await h.apply(db, USER, patchFor(id), [change])
    if (!applied.ok) throw new Error(JSON.stringify(applied))
    expect(await stored()).toBeUndefined()
    await h.undo(db, USER, id, applied.beforeState)
    expect(await stored()).toBe(8)
  })

  it('is left alone on a program that is not AI-planned, which does not read it', async () => {
    const id = await make({ blockWeeks: 8, phaseMode: 'manual' })
    const { h, db, patchFor, change } = await coach()
    expect((await h.preview(db, USER, patchFor(id))).consequences.map(c => c.text).join()).not.toContain('block length')
    expect((await h.apply(db, USER, patchFor(id), [change])).ok).toBe(true)
    expect(await stored()).toBe(8)
  })

  it('chosen again after that change is not overwritten by its undo', async () => {
    const id = await make({ blockWeeks: 8 })
    const { h, db, patchFor, change } = await coach()
    const applied = await h.apply(db, USER, patchFor(id), [change])
    if (!applied.ok) throw new Error(JSON.stringify(applied))
    await pool.query(`UPDATE programs SET block_weeks = 12 WHERE id = $1`, [id])
    await h.undo(db, USER, id, applied.beforeState)
    expect(await stored()).toBe(12)
  })
})
