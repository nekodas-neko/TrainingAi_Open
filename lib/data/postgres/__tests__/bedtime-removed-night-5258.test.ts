// #5258: a bedtime queued for a night another device removed can never land. It is answered as
// skipped, so the phone drops it. A day that never had a night is refused as before.
//
// Runs only against a real local dev Postgres, skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000005258'
const OTHER = '00000000-0000-4000-8000-000000005259'
const DAY = '2026-08-19'
const AT = '2026-08-18T13:00:00.000Z'

describe.skipIf(!canRun)('bedtime for a removed night (#5258)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const id of [USER, OTHER]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone)
         VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
        [id, `bed-${id}@example.com`])
    }
  })

  beforeEach(async () => {
    await pool.query('DELETE FROM sleep_sessions WHERE user_id = ANY($1::uuid[])', [[USER, OTHER]])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM sleep_sessions WHERE user_id = ANY($1::uuid[])', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[USER, OTHER]])
  })

  const night = (userId: string, start: string, removed: boolean) => pool.query(
    `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours, manual_entry, deleted_at)
     VALUES ($1, $2, $3, '2026-08-18T22:00:00Z', 7, true, $4)`,
    [userId, DAY, start, removed ? new Date() : null])
  const rows = async () => (await pool.query(
    'SELECT manual_sleep_start, updated_at, deleted_at FROM sleep_sessions WHERE user_id = $1 ORDER BY sleep_start', [USER])).rows
  const bedtime = (id: string, at: string | null = AT) => ({ id, domain: 'manual_bedtime' as const, date: DAY, payload: { at } })
  const push = (...mutations: ReturnType<typeof bedtime>[]) => repo.pushMutations(USER, mutations as never)
  const skipped = (id: string) => ({ id, domain: 'manual_bedtime', date: DAY, warning: 'skipped: the night was removed' })

  it('skips the bedtime when every night of the day is removed, however often it is sent', async () => {
    await night(USER, '2026-08-18T14:00:00Z', true)
    const before = await rows()

    const res = await push(bedtime('m1'), bedtime('m2', null))
    const again = await push(bedtime('m1'))

    expect(res.errors).toEqual([])
    expect(res.processed).toBe(2)
    expect(res.warnings).toEqual([skipped('m1'), skipped('m2')])
    expect(again.warnings).toEqual([skipped('m1')])
    expect(await rows()).toEqual(before)
  })

  it('writes it to the live night beside a removed one, saying nothing', async () => {
    await night(USER, '2026-08-18T14:00:00Z', true)
    await night(USER, '2026-08-18T15:00:00Z', false)

    const res = await push(bedtime('m1'))

    expect(res.warnings ?? []).toEqual([])
    expect((await rows())[1].manual_sleep_start).toEqual(new Date(AT))
  })

  it('refuses a day that never had a night, whoever else has a removed one there', async () => {
    await night(OTHER, '2026-08-18T14:00:00Z', true)

    const res = await push(bedtime('m1'))

    expect(res.processed).toBe(0)
    expect(res.errors.map(e => e.id)).toEqual(['m1'])
    expect(res.warnings ?? []).toEqual([])
  })
})
