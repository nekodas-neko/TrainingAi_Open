// #4007 review nit, and #4128 review item 2: the re-cost reads the lift's measured time profile on a request path, so its read
// is bounded, by DAYS and not by a count of sets: a count can drop the old heavy sets a band needs (200 heavy, then 450 light
// ones leaves the heavy band under its 10-sample gate), while a window of days keeps every band the generator's own costing
// reads, for any lift trained within it. A bound is an option of the read: with none, `getSetTimingRows` answers exactly what it
// always did (every generation's costing is unchanged). Made-up lifts, user and numbers; real Postgres.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { buildTimeProfiles } from '@trainingai/shared/workout/time-profile'
import { loadLiftFigureSignals, RECOST_TIMING } from '@trainingai/shared/ai-periodization/signals'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000004007')
const LIFT = 'Timing Bound Row 4007'
const BUSY = 'Timing Bound Busy 4007'
const DAY = 86_400_000

describe.skipIf(!canRun)('getSetTimingRows bounded to the window the re-cost uses (#4007, #4128)', () => {
  let pool: import('pg').Pool
  let repo: WorkoutRepository

  async function workout(name: string, daysAgo: number, sets: number, setTime: number, intensity: number) {
    const at = new Date(Date.now() - daysAgo * DAY - 3_600_000).toISOString()
    const ws = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Day',$2,$2) RETURNING id`, [USER, at])).rows[0].id
    const log = (await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at) VALUES ($1,$2,now()) RETURNING id`, [ws, name])).rows[0].id
    for (let n = 1; n <= sets; n++) {
      await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, set_time_sec, rest_time_sec, intensity_pct) VALUES ($1,$2,60,8,$3,$4,$5)`, [log, n, setTime, 60 + intensity, intensity])
    }
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'timing-4007@example.com','x','UTC')`, [USER])
    // LIFT: three sets 10, 100 and 500 days ago.
    await workout(LIFT, 10, 3, 41, 70)
    await workout(LIFT, 100, 3, 42, 70)
    await workout(LIFT, 500, 3, 43, 70)
    // BUSY, the review's case: 200 old heavy sets (20 workouts of 10, 120-139 days ago, inside the window) and 450 recent
    // light ones (45 workouts of 10, the last 45 days).
    for (let w = 0; w < 20; w++) await workout(BUSY, 120 + w, 10, 50, 92)
    for (let w = 0; w < 45; w++) await workout(BUSY, 1 + w, 10, 45, 60)
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('with no bound it answers every row, as before', async () => {
    expect(await repo.getSetTimingRows(USER, [LIFT])).toHaveLength(9)
  })

  it('a window of days answers the sets inside it only', async () => {
    expect((await repo.getSetTimingRows(USER, [LIFT], { sinceDays: 30 })).map(r => r.setTimeSec)).toEqual([41, 41, 41])
    expect((await repo.getSetTimingRows(USER, [LIFT], { sinceDays: 365 })).map(r => r.setTimeSec).sort()).toEqual([41, 41, 41, 42, 42, 42])
  })

  it('a window wider than the history answers all of it, the same rows as no bound', async () => {
    const all = await repo.getSetTimingRows(USER, [LIFT])
    const bounded = await repo.getSetTimingRows(USER, [LIFT], { sinceDays: 5000 })
    const key = (r: { setTimeSec: number | null }) => r.setTimeSec ?? 0
    expect([...bounded].sort((a, b) => key(a) - key(b))).toEqual([...all].sort((a, b) => key(a) - key(b)))
  })

  it('the re-cost reads the same time profile the generator costs from: 200 old heavy sets and 450 recent light ones', async () => {
    const generator = buildTimeProfiles(await repo.getSetTimingRows(USER, [BUSY]))[BUSY]
    const recost = buildTimeProfiles(await repo.getSetTimingRows(USER, [BUSY], RECOST_TIMING))[BUSY]
    expect(generator.restSamplesByBand.max).toBeGreaterThanOrEqual(10)
    expect(recost).toEqual(generator)
  })

  it('the re-cost asks for the window, and no generation costing does', async () => {
    const asked: unknown[] = []
    const fake = {
      getSetTimingRows: async (_u: string, _n: string[], opts?: unknown) => { asked.push(opts); return [] },
      getExerciseMuscleAssignments: async () => ({}),
    }
    await loadLiftFigureSignals(fake as never, USER, LIFT, [{ id: 'x', muscleGroups: ['back'] }])
    expect(asked).toEqual([RECOST_TIMING])
    expect(RECOST_TIMING.sinceDays).toBeGreaterThanOrEqual(180)
  })
})
