// #5238 through the repository: the two ways steps reach `body_metrics`, and the phone's offline push.
//
// Runs only against a real local dev Postgres — skips cleanly without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000005238'
const TZ = 'Australia/Sydney' // has a clock change

describe.skipIf(!canRun)('a day\'s steps (#5238)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let today: string

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `day-steps-${USER}@example.com`, TZ],
    )
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  beforeEach(async () => {
    vi.useRealTimers()
    await pool.query(`UPDATE users SET timezone = $2 WHERE id = $1`, [USER, TZ])
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
    today = todayInTz(TZ)
  })

  const send = (steps: number, source: 'health_connect' | 'oura_cloud' | 'manual', date = today) =>
    repo.upsertBodyMetrics(USER, [{ date, steps }], source)
  const stored = async (date = today) => (await repo.listBodyMetrics(USER, date, date))[0]

  it('keeps the larger count when the higher-ranked source reports late, in either order', async () => {
    await send(8000, 'health_connect')
    await send(3100, 'oura_cloud')
    expect(await stored()).toMatchObject({ steps: 8000, stepsSource: 'health_connect' })
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
    await send(3100, 'oura_cloud')
    await send(8000, 'health_connect')
    expect(await stored()).toMatchObject({ steps: 8000, stepsSource: 'health_connect' })
  })

  it('leaves a finished day to the source ladder', async () => {
    const yesterday = shiftDateStr(today, -1)
    await send(8000, 'health_connect', yesterday)
    await send(3100, 'oura_cloud', yesterday)
    expect((await stored(yesterday)).steps).toBe(3100)
  })

  it('writes the other columns of the same row as before', async () => {
    await repo.upsertBodyMetrics(USER, [{ date: today, steps: 8000, distanceKm: 6 }], 'health_connect')
    await repo.upsertBodyMetrics(USER, [{ date: today, steps: 3100, distanceKm: 2.5 }], 'oura_cloud')
    expect(await stored()).toMatchObject({ steps: 8000, distanceKm: 2.5 })
  })

  it('takes a typed number as a floor or a correction', async () => {
    await send(5000, 'health_connect')
    await send(9000, 'manual')
    expect(await stored()).toMatchObject({ steps: 9000, stepsSource: 'manual', stepsDevice: 5000 })
    await send(9600, 'health_connect')
    expect((await stored()).steps).toBe(9600)
    await send(3000, 'manual')
    await send(9900, 'health_connect')
    expect(await stored()).toMatchObject({ steps: 3000, stepsSource: 'manual', stepsDevice: 9900 })
  })

  it('takes an entry typed offline after the server got a larger device count', async () => {
    await send(7000, 'health_connect')
    await repo.pushMutations(USER, [{ id: 'm1', domain: 'body_metrics', date: today, payload: { steps: 6000, stepsDevice: 5000 } }])
    expect((await stored()).steps).toBe(7000)
    await repo.pushMutations(USER, [{ id: 'm2', domain: 'body_metrics', date: today, payload: { steps: 4000, stepsDevice: 5000 } }])
    expect(await stored()).toMatchObject({ steps: 4000, stepsSource: 'manual' })
  })

  it('counts the whole of a clock-change day as that day', async () => {
    // 5 April 2026 in Sydney is 25 hours long; both instants fall on it.
    for (const instant of ['2026-04-04T13:30:00Z', '2026-04-05T13:30:00Z']) {
      await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) })
      await send(8000, 'health_connect', '2026-04-05')
      await send(3100, 'oura_cloud', '2026-04-05')
      expect((await stored('2026-04-05')).steps, instant).toBe(8000)
      vi.useRealTimers()
    }
  })

  it('follows the user\'s own today after a time-zone move', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T20:00:00Z') }) // 11th in Sydney, 10th in Los Angeles
    await send(8000, 'health_connect', '2026-03-10')
    await pool.query(`UPDATE users SET timezone = 'America/Los_Angeles' WHERE id = $1`, [USER])
    await send(3100, 'oura_cloud', '2026-03-10')
    expect((await stored('2026-03-10')).steps).toBe(8000)
    await pool.query(`UPDATE users SET timezone = $2 WHERE id = $1`, [USER, TZ])
    await send(3100, 'oura_cloud', '2026-03-10')
    expect((await stored('2026-03-10')).steps).toBe(3100)
  })
})
