// #4625: `getYearReviewTotals` takes an optional exclusive end, so a finished month's volume and
// sessions exclude the next month's. Real query against a local dev Postgres; skips without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TEST_USER_ID = '00000000-0000-4000-8000-000000004625'

describe.skipIf(!canRun)('getYearReviewTotals with an end (#4625)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Pacific/Auckland') ON CONFLICT (id) DO NOTHING`,
      [TEST_USER_ID, `window-${TEST_USER_ID}@example.com`],
    )
  })
  afterAll(async () => {
    await pool.query('DELETE FROM workout_sessions WHERE user_id = $1', [TEST_USER_ID])
    await pool.query('DELETE FROM users WHERE id = $1', [TEST_USER_ID])
  })

  async function session(startedAt: string) {
    const start = new Date(startedAt)
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, '#4625', $2, $3)`,
      [TEST_USER_ID, start, new Date(start.getTime() + 3_600_000)],
    )
  }

  it('counts only workouts that started before the end, and keeps the start inclusive', async () => {
    await pool.query('DELETE FROM workout_sessions WHERE user_id = $1', [TEST_USER_ID])
    await session('2026-10-31T11:00:00Z') // 1 Nov 00:00 in Auckland: first instant of the month, counted
    await session('2026-11-15T01:00:00Z')
    await session('2026-11-30T10:59:00Z') // 30 Nov 23:59 local, counted
    await session('2026-11-30T11:00:00Z') // 1 Dec 00:00 local: next month, not counted
    await session('2026-10-31T10:59:00Z') // 31 Oct 23:59 local: before the month
    const from = new Date('2026-10-31T11:00:00Z')
    const to = new Date('2026-11-30T11:00:00Z')
    expect((await repo.getYearReviewTotals(TEST_USER_ID, from, to)).sessionCount).toBe(3)
    expect((await repo.getYearReviewTotals(TEST_USER_ID, from)).sessionCount).toBe(4)
    expect((await repo.getSessionLoadsFrom(TEST_USER_ID, from, to)).length).toBe(3)
  })
})
