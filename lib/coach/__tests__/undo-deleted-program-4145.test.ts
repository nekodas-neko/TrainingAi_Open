// #4145 review: the Coach's two program undos (phase change, early deload) agree on a program that has
// been deleted since: both refuse, with the same plain reason, and write nothing. Needs DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-0000000041a1')
const PROGRAM = testId('00000000-0000-4000-8000-0000000041a2')

describe.skipIf(!canRun)('Coach undo on a deleted program (#4145)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let phase: typeof import('@/lib/coach/domains/program-phase')
  let deload: typeof import('@/lib/coach/domains/early-deload')

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    phase = await import('@/lib/coach/domains/program-phase')
    deload = await import('@/lib/coach/domains/early-deload')
    pool = getPool()
    db = getDb()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER, `undo-4145-${USER}@example.com`])
    await pool.query(
      `INSERT INTO programs (id, user_id, name, is_active, phase_mode, deleted_at) VALUES ($1, $2, 'Gone Block', false, 'automatic', now())`,
      [PROGRAM, USER])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('both refuse a program deleted since the change, the same way', async () => {
    const a = await phase.programPhaseHandler.undo(db, USER, PROGRAM, { phaseMode: 'manual' })
    const b = await deload.earlyDeloadHandler('2026-11-29', 'Australia/Brisbane')
      .undo(db, USER, PROGRAM, { earlyDeloadWeekStart: null, sessionIds: [], wasFlagged: false })
    expect(a).toMatchObject({ ok: false, reason: 'invalid' })
    expect(b).toEqual(a)
    const { rows } = await pool.query(`SELECT phase_mode FROM programs WHERE id = $1`, [PROGRAM])
    expect(rows[0].phase_mode).toBe('automatic')
  })
})
