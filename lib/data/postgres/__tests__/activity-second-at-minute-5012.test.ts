// #5012. `POST /api/activity-logs` answered 201 with the older row for a second activity starting
// in the same minute, and the sender cleared its draft. Run against a real database through the route.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const dbUrl = process.env.DATABASE_URL || process.env.LOCAL_DATABASE_URL
const canRun = !!dbUrl && !dbUrl.includes('prod')
if (canRun) process.env.DATABASE_URL = dbUrl

const USER = randomUUID()
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const DAY = '2026-05-03'
const run = {
  date: DAY, activityType: 'walk', title: 'Morning walk', startTime: '07:00', durationMin: 30,
  distanceKm: 2.4, splits: [{ km: 1, paceSec: 700 }], notes: 'By the river',
}

describe.skipIf(!canRun)('a second activity at the same start minute', () => {
  let pool: import('pg').Pool
  let POST: (req: never) => Promise<Response>

  beforeAll(async () => {
    pool = new (await import('pg')).Pool({ connectionString: dbUrl })
    ;({ POST } = await import('@/app/api/activity-logs/route') as never)
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`,
      [USER, `clash-${USER}@example.invalid`])
  })
  beforeEach(async () => { await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER]) })
  afterAll(async () => {
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.end()
  })

  const post = async (body: object) => {
    const res = await POST(new Request('http://x/api/activity-logs', { method: 'POST', body: JSON.stringify(body) }) as never)
    return { status: res.status, body: await res.json() }
  }
  const rows = async () => (await pool.query(
    `SELECT title, start_time::text AS start_time, deleted_at IS NOT NULL AS deleted
       FROM activity_logs WHERE user_id = $1 ORDER BY deleted_at NULLS LAST`, [USER])).rows

  it('tells a saved activity, a retry of it and a different one apart', async () => {
    const first = await post(run)
    expect([first.status, first.body.outcome]).toEqual([201, 'saved'])

    const retry = await post(run)
    expect([retry.status, retry.body.outcome]).toEqual([200, 'already_saved'])
    expect(retry.body.activityLog.id).toBe(first.body.activityLog.id)

    const other = await post({ ...run, title: 'Treadmill', activityType: 'treadmill' })
    expect([other.status, other.body.outcome]).toEqual([409, 'different_activity'])
    expect(other.body.error).toBe(`Another activity is already logged on ${DAY} at 07:00`)
    expect(await rows()).toEqual([{ title: 'Morning walk', start_time: '07:00:00', deleted: false }])
  })

  it('stores a new activity at a deleted one’s minute, and leaves the deleted one deleted', async () => {
    const old = await post(run)
    await pool.query(`UPDATE activity_logs SET deleted_at = now() WHERE id = $1`, [old.body.activityLog.id])
    const next = await post({ ...run, title: 'Second go' })
    expect([next.status, next.body.outcome]).toEqual([201, 'saved'])
    expect(await rows()).toEqual([
      { title: 'Morning walk', start_time: null, deleted: true },
      { title: 'Second go', start_time: '07:00:00', deleted: false },
    ])
  })
})
