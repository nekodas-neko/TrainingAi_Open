// #5060: when a pushed activity is filed under a row the server already has, the push answer names
// that row, and a retry of the same upload is told the same one.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without one.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const USER = '00000000-0000-4000-8000-000000005060'
const THEIRS = '10000000-0000-4000-8000-000000005061'
const MINE = '10000000-0000-4000-8000-000000005062'
const OTHER = '10000000-0000-4000-8000-000000005063'
const DAY = '2026-07-09'
const canRun = !!process.env.DATABASE_URL

// Fractions and a text field, so the retry has to match what the columns hand back.
const activity = (id: string, title = 'Walk') => ({
  id, activityType: 'walk', title, startTime: '07:00', durationMin: 30.5, distanceKm: 2.37, notes: 'A note',
})

describe.skipIf(!canRun)('a pushed activity filed under a row already there (#5060)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let n = 0

  const push = (payload: Record<string, unknown>) =>
    repo.pushMutations(USER, [{ id: `m-${n++}`, domain: 'activity_logs', date: DAY, payload }])
  const rows = async () => (await pool.query(
    `SELECT id, title, deleted_at FROM activity_logs WHERE user_id = $1 ORDER BY id`, [USER])).rows

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER, `filed-under-${USER}@example.com`])
  })
  afterAll(async () => { await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER]) })
  beforeEach(async () => { await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER]) })

  const imported = () => pool.query(
    `INSERT INTO activity_logs (id, user_id, date, activity_type, title, start_time, external_source, external_id)
     VALUES ($1, $2, $3, 'walk', 'Imported', '07:00', 'health_connect', 'made-up-1')`, [THEIRS, USER, DAY])
  const deleted = () => pool.query(
    `INSERT INTO activity_logs (id, user_id, date, activity_type, title, start_time, deleted_at)
     VALUES ($1, $2, $3, 'walk', 'Deleted', '07:00', now())`, [THEIRS, USER, DAY])

  // #5264: a deleted row is not taken over, so the save keeps its own id and there is nothing to name.
  it('files a save at a deleted one’s minute under its own id, the same on a retry', async () => {
    await deleted()
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await push(activity(MINE))).toEqual({ processed: 1, errors: [] })
    }
    expect((await rows()).map(r => [r.id, r.deleted_at === null])).toEqual([[THEIRS, false], [MINE, true]])
  })

  for (const [name, seed] of [['an import it takes over', imported]] as const) {
    it(`names ${name}, the same on a retry, and the edit lands on it`, async () => {
      await seed()
      const first = await push(activity(MINE))
      expect(first).toMatchObject({ processed: 1, errors: [], filed: [{ rowId: THEIRS }] })
      const retry = await push(activity(MINE))
      expect(retry).toMatchObject({ processed: 1, errors: [], filed: [{ rowId: THEIRS }] })
      expect(await push(activity(THEIRS, 'Edited'))).not.toHaveProperty('filed')
      expect(await rows()).toEqual([{ id: THEIRS, title: 'Edited', deleted_at: null }])
    })
  }

  it('says nothing for a save filed under its own id', async () => {
    expect(await push(activity(MINE))).toEqual({ processed: 1, errors: [] })
  })

  it('still refuses a different activity at the same minute', async () => {
    await push(activity(MINE))
    const res = await push(activity(OTHER, 'Another'))
    expect(res.processed).toBe(0)
    expect(res.errors).toHaveLength(1)
    expect(res).not.toHaveProperty('filed')
    expect((await rows()).map(r => r.title)).toEqual(['Walk'])
  })
})
