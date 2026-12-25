// #5206: a finish sent again after the workout was removed as empty (its first answer was lost, or a second
// phone sends one) is already done. It was answered not found, so the phone set it aside under Sync health.
// Needs DATABASE_URL. Made-up names and numbers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'crypto'
import { todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000521001', OTHER = '00000000-0000-4000-8000-000000521002'
const today = todayInTz(TZ)

describe.skipIf(!canRun)('a second finish of a workout removed as empty (#5206)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const finish = (user: string, ws: string) =>
    repo.pushMutations(user, [{ id: randomUUID(), domain: 'complete_workout', date: today, payload: { workoutSessionId: ws } }] as never)
  const removed = async (completed: boolean) => {
    const ws = randomUUID()
    await pool.query(
      `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, deleted_at, updated_at)
       VALUES ($1, $2, 'Again Day', now() - interval '1 hour', ${completed ? 'now()' : 'NULL'}, now(), now() - interval '1 minute')`,
      [ws, USER])
    return ws
  }
  const row = async (ws: string) => (await pool.query(`SELECT * FROM workout_sessions WHERE id = $1`, [ws])).rows[0]

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
        [u, `again-5206-${u}@example.com`, TZ])
    }
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id IN ($1, $2)`, [USER, OTHER]) })

  it('is answered as done, and writes nothing', async () => {
    const ws = await removed(false)
    const before = await row(ws)
    expect((await finish(USER, ws)).errors).toEqual([])
    expect(await row(ws)).toEqual(before)
  })

  it('stays not found for another user, for a finished workout since deleted and for an unknown one', async () => {
    const ws = await removed(false)
    for (const [user, id] of [[OTHER, ws], [USER, await removed(true)], [USER, randomUUID()]]) {
      expect((await finish(user, id)).errors).toMatchObject([{ error: expect.stringContaining('Workout session not found') }])
    }
  })
})
