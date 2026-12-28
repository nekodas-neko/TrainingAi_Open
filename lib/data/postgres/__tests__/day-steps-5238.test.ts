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

  type Source = 'health_connect' | 'health_connect_native' | 'oura_cloud' | 'manual'
  const send = (steps: number, source: Source, date = today) =>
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
    // Finished again, and it holds both counts: still the larger.
    expect((await stored('2026-03-10')).steps).toBe(8000)
  })

  // The day is filled today, and the next morning is then played on it.
  const nextMorning = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.now() + 24 * 3600 * 1000) })

  it('keeps yesterday when both sources send the same counts again', async () => {
    await send(10000, 'health_connect')
    await send(8000, 'oura_cloud')
    nextMorning()
    await send(8000, 'oura_cloud')
    await send(10000, 'health_connect')
    await send(8000, 'oura_cloud')
    expect(await stored()).toMatchObject({ steps: 10000, stepsSource: 'health_connect' })
  })

  it('keeps a floor a device passed when the other source is sent again', async () => {
    await send(5000, 'health_connect')
    await send(8000, 'oura_cloud')
    await send(9000, 'manual')
    await send(9500, 'health_connect')
    nextMorning()
    await send(8000, 'oura_cloud')
    expect((await stored()).steps).toBe(9500)
  })

  it('shows the other source\'s count when one revises down', async () => {
    await send(10000, 'health_connect')
    await send(8000, 'oura_cloud')
    await send(5000, 'health_connect')
    expect(await stored()).toMatchObject({ steps: 8000, stepsSource: 'oura_cloud' })
  })

  it('takes only a deleted record\'s own count away', async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { withdrawDaySteps } = await import('@/lib/data/postgres/slices/day-steps')
    await send(10000, 'health_connect_native')
    await send(8000, 'oura_cloud')
    await withdrawDaySteps(getDb(), USER, today, 'health_connect_native', 10000)
    expect(await stored()).toMatchObject({ steps: 8000, stepsSource: 'oura_cloud' })
  })

  it('does not drop a day filled live to a first ring count that arrives after midnight', async () => {
    await send(10000, 'health_connect')
    nextMorning()
    await send(8000, 'oura_cloud')
    expect(await stored()).toMatchObject({ steps: 10000, stepsSource: 'health_connect' })
  })

  it('ends on the same day in every order of the same arrivals, either side of midnight', async () => {
    const arrivals: [number, Source][] = [[10000, 'health_connect'], [8000, 'oura_cloud'], [6000, 'health_connect_native']]
    const orders = arrivals.flatMap(a => arrivals.filter(b => b !== a)
      .map(b => [a, b, arrivals.find(c => c !== a && c !== b)!]))
    expect(orders).toHaveLength(6)
    for (const order of orders) {
      for (const beforeMidnight of [1, 2, 3]) {
        vi.useRealTimers()
        await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
        for (const [i, [steps, source]] of order.entries()) {
          if (i === beforeMidnight) nextMorning()
          await send(steps, source)
        }
        expect(await stored(), `${JSON.stringify(order)} ${beforeMidnight}`)
          .toMatchObject({ steps: 10000, stepsSource: 'health_connect' })
      }
    }
  })

  it('costs the same number of queries for 1, 30 and 365 days', async () => {
    const { Client } = (await import('pg')).default
    const days = (n: number) => Array.from({ length: n }, (_, i) => ({ date: shiftDateStr(today, -i), steps: 4000 + i }))
    const queries = async (n: number) => {
      const spy = vi.spyOn(Client.prototype, 'query')
      await repo.upsertBodyMetrics(USER, days(n), 'health_connect')
      const count = spy.mock.calls.length
      spy.mockRestore()
      return count
    }
    const counts: Record<string, number> = {}
    for (const n of [1, 30, 365]) {
      await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
      counts[`first ${n}`] = await queries(n)
      counts[`again ${n}`] = await queries(n)
    }
    console.info(JSON.stringify(counts))
    expect(counts).toEqual({ 'first 1': 10, 'again 1': 9, 'first 30': 10, 'again 30': 9, 'first 365': 10, 'again 365': 9 })
    expect(await stored(shiftDateStr(today, -364))).toMatchObject({ steps: 4364, stepsSource: 'health_connect' })
  })

  // Two imports sharing days must lock them the same way round, however each sent them. The insert locks
  // first, so the days are sorted before it: while the earlier day is held, the later one is still free.
  it('locks the days of an import in date order, whatever order they were sent in', async () => {
    const yesterday = shiftDateStr(today, -1)
    await send(1000, 'health_connect', yesterday)
    await send(1000, 'health_connect')
    const lock = `SELECT 1 FROM body_metrics WHERE user_id = $1 AND date = $2 FOR UPDATE`
    const holder = await pool.connect()
    let write: Promise<void> | undefined
    try {
      await holder.query('BEGIN')
      await holder.query(lock, [USER, yesterday])
      const { rows: [{ pid }] } = await holder.query('SELECT pg_backend_pid() AS pid')
      write = repo.upsertBodyMetrics(USER, [{ date: today, steps: 2000 }, { date: yesterday, steps: 2000 }], 'health_connect')
      await vi.waitUntil(async () => (await pool.query(
        `SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid])).rowCount, { interval: 10 })
      await holder.query(`${lock} NOWAIT`, [USER, today])
    } finally {
      await holder.query('ROLLBACK')
      holder.release()
      await write
    }
    expect((await stored()).steps).toBe(2000)
  })
})
