// #4610 against a real Postgres: "trained" is a completed workout, on the local day it was completed.
// The Training calendar's dots (`completedDays`) follow it; `trainedDays`, which the streak and the
// trials read, is unchanged. Made-up sessions; runs only with DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const authUser = vi.hoisted(() => ({ current: null as null | { id: string; timezone: string } }))
vi.mock('@/auth', () => ({ auth: async () => (authUser.current ? { user: authUser.current } : null) }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Pacific/Auckland'
const USER = '00000000-0000-4000-8000-000000004610'
const LIFT = 'Lift 4610'
// Local wall clock in Auckland (UTC+13 in December).
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+13:00`)

describe.skipIf(!canRun)('the Training calendar dots completed workouts (#4610)', () => {
  let pool: import('pg').Pool
  let body: { trainedDays: Record<string, string[]>; completedDays: Record<string, string[]> }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'trained-4610@example.com','x',$2)`, [USER, TZ])
    const workout = async (name: string, started: Date, done: Date | null, opts: { deleted?: boolean; logged?: boolean } = {}) => {
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, deleted_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [USER, name, started, done, opts.deleted ? new Date() : null])).rows[0].id
      if (opts.logged !== false) {
        await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, estimated_1rm, logged_at) VALUES ($1,$2,100,$3)`, [ws, LIFT, started])
      }
    }
    await workout('Finished', at('2026-12-07', '12:00'), at('2026-12-07', '13:00'))
    await workout('Abandoned', at('2026-12-08', '12:00'), null)
    await workout('OverMidnight', at('2026-12-09', '23:30'), at('2026-12-10', '00:20'))
    await workout('Deleted', at('2026-12-11', '12:00'), at('2026-12-11', '13:00'), { deleted: true })
    // Finished in December, started in November: it is December's.
    await workout('OverMonth', at('2026-11-30', '23:30'), at('2026-12-01', '00:20'))

    authUser.current = { id: USER, timezone: TZ }
    const { GET } = await import('@/app/api/calendar-data/route')
    const url = 'http://localhost/api/calendar-data?year=2026&month=12'
    body = await (await GET(Object.assign(new Request(url), { nextUrl: new URL(url) }) as never)).json()
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('dots the day each workout was completed, and nothing for one never finished or deleted', () => {
    expect(body.completedDays).toEqual({
      '2026/12/01': ['OverMonth'],
      '2026/12/07': ['Finished'],
      '2026/12/10': ['OverMidnight'],
    })
  })

  it('leaves `trainedDays` as it was, for the streak and the trials', () => {
    expect(body.trainedDays).toEqual({
      '2026/12/07': ['Finished'],
      '2026/12/08': ['Abandoned'],
      '2026/12/09': ['OverMidnight'],
    })
  })
})
