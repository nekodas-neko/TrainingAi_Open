// #4007 review nit: the re-cost reads the lift's measured time profile on a request path, so it asks for the most recent
// sets only. A bound is an option of the read: with none, `getSetTimingRows` answers exactly what it always did (every
// generation's costing is unchanged). Made-up lift, user and numbers; real Postgres.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { loadLiftFigureSignals, RECOST_TIMING_ROWS } from '@trainingai/shared/ai-periodization/signals'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004007'
const LIFT = 'Timing Bound Row 4007'

describe.skipIf(!canRun)('getSetTimingRows bounded to the sets the re-cost uses (#4007)', () => {
  let pool: import('pg').Pool
  let repo: WorkoutRepository

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'timing-4007@example.com','x','UTC')`, [USER])
    // Six workouts of three sets each, the n-th one n days after the first; set_time_sec carries the workout's number.
    for (let w = 1; w <= 6; w++) {
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Day',$2,$2) RETURNING id`,
        [USER, `2026-11-${String(w).padStart(2, '0')}T01:00:00Z`])).rows[0].id
      const log = (await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at) VALUES ($1,$2,now()) RETURNING id`, [ws, LIFT])).rows[0].id
      for (let n = 1; n <= 3; n++) {
        await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, set_time_sec, rest_time_sec, intensity_pct) VALUES ($1,$2,60,8,$3,90,70)`, [log, n, 40 + w])
      }
    }
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('with no bound it answers every row, as before', async () => {
    expect(await repo.getSetTimingRows(USER, [LIFT])).toHaveLength(18)
  })

  it('a bound answers the most recent sets only', async () => {
    const rows = await repo.getSetTimingRows(USER, [LIFT], { recent: 7 })
    expect(rows).toHaveLength(7)
    // Newest workout (6) first: its three sets, then workout 5's three, then one of workout 4's.
    expect(rows.map(r => r.setTimeSec)).toEqual([46, 46, 46, 45, 45, 45, 44])
  })

  it('a bound larger than the history answers all of it, the same rows as no bound', async () => {
    const all = await repo.getSetTimingRows(USER, [LIFT])
    const bounded = await repo.getSetTimingRows(USER, [LIFT], { recent: 5000 })
    expect([...bounded].sort((a, b) => (a.setTimeSec ?? 0) - (b.setTimeSec ?? 0))).toEqual([...all].sort((a, b) => (a.setTimeSec ?? 0) - (b.setTimeSec ?? 0)))
  })

  it('the re-cost asks for the bound, and no generation costing does', async () => {
    const asked: unknown[] = []
    const fake = {
      getSetTimingRows: async (_u: string, _n: string[], opts?: unknown) => { asked.push(opts); return [] },
      getExerciseMuscleAssignments: async () => ({}),
    }
    await loadLiftFigureSignals(fake as never, USER, LIFT, [{ id: 'x', muscleGroups: ['back'] }])
    expect(asked).toEqual([{ recent: RECOST_TIMING_ROWS }])
    expect(RECOST_TIMING_ROWS).toBeGreaterThanOrEqual(200)
  })
})
