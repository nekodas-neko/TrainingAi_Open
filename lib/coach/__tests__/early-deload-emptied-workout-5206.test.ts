// #5206: the early-deload card does not count a workout whose exercises were all deleted. Needs DATABASE_URL. Made-up names.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const startedAt = new Date(`${today}T12:00:00+10:00`)
const USER = '00000000-0000-4000-8000-000000520901', PROGRAM = '00000000-0000-4000-8000-000000520902'
const EMPTIED = '00000000-0000-4000-8000-000000520903', TRAINED = '00000000-0000-4000-8000-000000520904'

describe.skipIf(!canRun)("the early-deload card's count of today's sessions (#5206)", () => {
  let pool: import('pg').Pool

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3)`, [USER, `deload-5206-${USER}@example.com`, TZ])
    await pool.query(`INSERT INTO programs (id, user_id, name, is_active, phase_mode) VALUES ($1, $2, 'Deload Block', true, 'automatic')`, [PROGRAM, USER])
    for (const [ws, gone] of [[EMPTIED, startedAt], [TRAINED, null]] as const) {
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1, $2, 'Deload Day', $3)`, [ws, USER, startedAt])
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, muscle_groups, deleted_at) VALUES ($1, 'Deload 5206 Press', $2, ARRAY['chest'], $3)`,
        [ws, startedAt, gone])
    }
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  const texts = async (to: boolean) => {
    const { earlyDeloadHandler } = await import('@/lib/coach/domains/early-deload')
    const db = (await import('@/lib/data/postgres/client')).getDb()
    const out = await earlyDeloadHandler(today, TZ).preview(db, USER,
      { domain: 'early_deload', targetId: PROGRAM, changes: [{ id: 'c1', field: 'deloadNow', from: !to, to }] } as never)
    return out.consequences.map(c => c.text)
  }

  it('starting a week warns about the one session that holds an exercise', async () => {
    expect(await texts(true)).toContain('1 session logged today stops counting toward your cycle')
  })

  it('ending a week says the same number counts again', async () => {
    await pool.query(`UPDATE programs SET early_deload_week_start = $2 WHERE id = $1`, [PROGRAM, today])
    expect(await texts(false)).toContain('1 session logged today count toward your cycle again')
  })
})
