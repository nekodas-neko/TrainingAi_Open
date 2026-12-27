// #4311. An edit that moves an activity onto the start time of a DELETED activity on the same date was
// refused, naming an activity the person cannot see. The tombstone's start_time is now cleared in the
// same transaction and the edit lands; a clash with a LIVE row is still refused. DB-backed: skips
// without DATABASE_URL. The adapter writes through the shared pool, so a case cannot sit inside one
// rolled-back transaction; each case deletes its own rows instead (same as the #3859 test).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004311'
const DAY = '2026-11-10'

describe.skipIf(!canRun)('activity edit onto a start time held by a tombstone (#4311)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const payload = (id: string, startTime: string, title = 'Walk') => ({
    id, activityType: 'walk', title, startTime, durationMin: 30,
  })
  const push = (p: Record<string, unknown>) =>
    repo.pushMutations(USER, [{ id: randomUUID(), domain: 'activity_logs', date: DAY, payload: p }])
  const rows = async () => (await pool.query(
    `SELECT id, to_char(start_time, 'HH24:MI') AS "startTime", title, deleted_at IS NOT NULL AS deleted
       FROM activity_logs WHERE user_id = $1 ORDER BY title`, [USER],
  )).rows

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER, 'al-4311@example.com'])
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const clean = () => pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [USER])

  it('applies the edit and frees the tombstone\'s minute', async () => {
    await clean()
    const dead = randomUUID(), mover = randomUUID()
    await push(payload(dead, '09:00', 'Old walk'))
    await push(payload(mover, '07:00', 'Mover'))
    // The tombstone's updated_at starts in the past, so the bump below is visible to the delta pull.
    await pool.query(`UPDATE activity_logs SET deleted_at = now(), updated_at = now() - interval '1 day' WHERE id = $1`, [dead])

    const result = await push(payload(mover, '09:00', 'Mover'))
    expect(result.errors).toEqual([])
    const r = await rows()
    expect(r.find(x => x.title === 'Mover')).toMatchObject({ startTime: '09:00', deleted: false })
    expect(r.find(x => x.title === 'Old walk')).toMatchObject({ startTime: null, deleted: true })
    const { rows: [bumped] } = await pool.query(
      `SELECT updated_at > now() - interval '1 hour' AS fresh FROM activity_logs WHERE id = $1`, [dead])
    expect(bumped.fresh).toBe(true)
    await clean()
  })

  it('still refuses an edit onto a live row\'s minute and changes nothing', async () => {
    await clean()
    const live = randomUUID(), mover = randomUUID()
    await push(payload(live, '09:00', 'Live walk'))
    await push(payload(mover, '07:00', 'Mover'))

    const result = await push(payload(mover, '09:00', 'Mover'))
    expect(result.errors.length).toBeGreaterThan(0)
    const r = await rows()
    expect(r.find(x => x.title === 'Mover')?.startTime).toBe('07:00')
    expect(r.find(x => x.title === 'Live walk')).toMatchObject({ startTime: '09:00', deleted: false })
    await clean()
  })

  // The web create takes no account lock, so it can take the deleted row's minute after the edit
  // read the clash. Another connection holds the tombstone and does what that create does.
  it('refuses in words when a new activity takes the minute mid-edit', async () => {
    await clean()
    const dead = randomUUID(), mover = randomUUID()
    await push(payload(dead, '09:00', 'Old walk'))
    await push(payload(mover, '07:00', 'Mover'))
    await pool.query(`UPDATE activity_logs SET deleted_at = now() WHERE id = $1`, [dead])

    const other = await pool.connect()
    let saved: Promise<unknown>
    try {
      await other.query('BEGIN')
      await other.query('UPDATE activity_logs SET start_time = NULL WHERE id = $1', [dead])
      saved = repo.saveActivityLog(USER,
        { ...payload(mover, '09:00', 'Mover'), date: DAY } as never, { overwrite: true })
        .catch((err: unknown) => err)
      await expect.poll(async () => (await pool.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query ILIKE '%update "activity_logs"%'`)).rows[0].n,
      ).toBeGreaterThan(0)
      await other.query(
        `INSERT INTO activity_logs (id, user_id, date, activity_type, title, start_time, duration_min)
         VALUES ($1, $2, $3, 'walk', 'New walk', '09:00', 30)`, [randomUUID(), USER, DAY])
      await other.query('COMMIT')
    } finally {
      other.release()
    }
    expect(String(await saved)).toContain('Another activity is already logged')
    expect((await rows()).find(x => x.title === 'Mover')?.startTime).toBe('07:00')
    await clean()
  })
})
