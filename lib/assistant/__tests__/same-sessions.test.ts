// #5019: `training_summary` and `workouts` count the same finished workouts.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501ac'

async function session(startedAt: string, completedAt: string | null, sets: number) {
  const ws = await raw(`INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Lower', $2, $3) RETURNING id`,
    [USER, startedAt, completedAt])
  if (!sets) return
  const el = await raw(
    `INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, muscle_groups, logged_at) VALUES ($1, 'Madeup Squat', 500, ARRAY['Quads'], $2) RETURNING id`,
    [ws.rows[0].id, startedAt])
  for (let n = 1; n <= sets; n++) await raw(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1, $2, 100, 5)`, [el.rows[0].id, n])
}

describe.skipIf(!canRun)('the workouts both tools count', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    // Brisbane is UTC+10: the first crosses local midnight.
    await session('2025-03-04T23:30:00+10:00', '2025-03-05T00:20:00+10:00', 2)
    await session('2025-03-05T12:00:00+10:00', '2025-03-05T12:30:00+10:00', 0)
    await session('2025-03-06T12:00:00+10:00', null, 3)
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('counts the finished ones in both, and the unfinished one in neither', async () => {
    const range = { from: '2025-03-01', to: '2025-03-31' }
    const { data } = await call(key, 'workouts', range)
    const summary = (await call(key, 'training_summary', { ...range, group: 'month' })).data.periods[0]
    expect(data.workouts).toHaveLength(2)
    expect(summary).toMatchObject({ sessions: 2, sets: 2, volume_kg: 500, weighted_sets_by_muscle: { quads: 2 } })
    expect(data.workouts[1]).toMatchObject({ started_date: '2025-03-04', finished_date: '2025-03-05' })
  })
})
