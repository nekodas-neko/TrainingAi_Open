// #5206: the Coach's day list does not name a workout whose exercises were all deleted. Needs DATABASE_URL. Made-up names.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const startedAt = new Date(`${today}T12:00:00+10:00`)
const USER = '00000000-0000-4000-8000-000000520801'
const EMPTIED = '00000000-0000-4000-8000-000000520802', TRAINED = '00000000-0000-4000-8000-000000520803'

describe.skipIf(!canRun)("the Coach's day list and an emptied workout (#5206)", () => {
  let pool: import('pg').Pool

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3)`, [USER, `coach-day-5206-${USER}@example.com`, TZ])
    for (const [ws, name, gone] of [[EMPTIED, 'Emptied Day', startedAt], [TRAINED, 'Trained Day', null]] as const) {
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1, $2, $3, $4)`, [ws, USER, name, startedAt])
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, muscle_groups, deleted_at) VALUES ($1, 'Day 5206 Press', $2, ARRAY['chest'], $3)`,
        [ws, startedAt, gone])
    }
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('names only the workout that holds an exercise', async () => {
    const { resolveCoachContext } = await import('@/lib/coach/context')
    const db = (await import('@/lib/data/postgres/client')).getDb()
    const repo = await (await import('@/lib/data')).getRepository()
    const r = await resolveCoachContext(db, repo, USER, { origin: 'day', date: today }, TZ, { training: true })
    const block = (r as { block: string }).block
    expect(block).toContain('Workouts that day: "Trained Day"')
    expect(block).not.toContain('Emptied Day')
  })
})
