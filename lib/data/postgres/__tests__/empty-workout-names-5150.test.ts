// #5150: the calendar and streak answers say which of a day's names only an empty workout gave, so a program
// session called "Workout" is not read as done. Needs DATABASE_URL. Made-up names.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'
import { NO_PROGRAM_PHASE } from '@trainingai/shared/workout/no-program'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000515001'

describe.skipIf(!canRun)('names that only an empty workout gave (#5150)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const today = todayInTz(TZ)
  const key = today.replace(/-/g, '/')
  const [year, month] = today.split('-').map(Number)

  async function workout(name: string, hour: number, phaseType: string | null) {
    const at = new Date(`${today}T0${hour}:00:00+10:00`)
    const id = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, phase_type) VALUES ($1,$2,$3,$3,$4) RETURNING id`,
      [USER, name, at, phaseType])).rows[0].id
    await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, volume) VALUES ($1,'Test row',$2,100)`, [id, at])
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
      [USER, `empty-5150-${USER}@example.com`, TZ])
  })

  afterAll(async () => {
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('lists the name while only an empty workout has it, and keeps the day as trained', async () => {
    await workout('Workout', 1, NO_PROGRAM_PHASE)
    await workout('Test Push', 2, null)
    const names = { [key]: expect.arrayContaining(['Workout', 'Test Push']) }
    const calendar = await repo.getCalendarData(USER, year, month, TZ)
    expect(calendar).toMatchObject({ trainedDays: names, completedDays: names,
      emptyOnlyDays: { [key]: ['Workout'] }, emptyOnlyCompletedDays: { [key]: ['Workout'] } })
    expect(await repo.getRecentTrainedDays(USER, 7, TZ)).toMatchObject({ trainedDays: names, emptyOnlyDays: { [key]: ['Workout'] } })
  })

  it('drops it, and the list with it, once a program workout of that name is done the same day', async () => {
    await workout('Workout', 3, null)
    const calendar = await repo.getCalendarData(USER, year, month, TZ)
    expect(calendar.emptyOnlyDays).toBeUndefined()
    expect(calendar.emptyOnlyCompletedDays).toBeUndefined()
    expect((await repo.getRecentTrainedDays(USER, 7, TZ)).emptyOnlyDays).toBeUndefined()
  })
})
