// #4251: next-session muscle recovery reads workouts from local midnight seven days back, not from
// "now − 7 × 24 h". Runs only against a real local dev Postgres — skips cleanly in CI.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TEST_USER_ID = '00000000-0000-4000-8000-0000000425a1'

describe.skipIf(!canRun)('getNextSession — recovery window start (#4251)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  async function cleanup() {
    await pool.query(
      `DELETE FROM session_exercises WHERE session_id IN (
         SELECT ps.id FROM program_sessions ps JOIN programs p ON p.id = ps.program_id WHERE p.user_id = $1)`,
      [TEST_USER_ID],
    )
    await pool.query(`DELETE FROM program_sessions WHERE program_id IN (SELECT id FROM programs WHERE user_id = $1)`, [TEST_USER_ID])
    await pool.query(`DELETE FROM programs WHERE user_id = $1`, [TEST_USER_ID])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [TEST_USER_ID, `window-${TEST_USER_ID}@example.com`, TZ],
    )
    await cleanup()
    const { rows: [prog] } = await pool.query(
      `INSERT INTO programs (user_id, name, is_active, phase_mode, started_at, sessions_per_cycle)
       VALUES ($1, 'AI Program', true, 'ai_dynamic', NOW(), 1) RETURNING id`,
      [TEST_USER_ID],
    )
    const { rows: [sess] } = await pool.query(
      `INSERT INTO program_sessions (program_id, name, position, icon) VALUES ($1, 'Lower', 0, 'Dumbbell') RETURNING id`,
      [prog.id],
    )
    await pool.query(
      `INSERT INTO session_exercises (session_id, exercise_name, muscle_groups, position) VALUES ($1, 'Barbell Squat', ARRAY['quads'], 0)`,
      [sess.id],
    )
  })

  afterAll(async () => {
    if (canRun) await cleanup()
  })

  it('opens the workout read at local midnight seven days back', async () => {
    const spy = vi.spyOn(repo, 'getWorkoutSessionsFrom')
    await repo.getNextSession(TEST_USER_ID, TZ)
    const from = spy.mock.calls[0]?.[1] as Date
    expect(from.getTime()).toBe(dateStrMidnightInTz(shiftDateStr(todayInTz(TZ), -7), TZ).getTime())
    spy.mockRestore()
  })
})
