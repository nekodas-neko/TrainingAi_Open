// #5279 against the database: each local day's peak is `computeObservedHr`'s max over that day's
// merged heart rate, and the kept answer follows later writes. Every bpm is made up.
//
// Runs only against a real local dev Postgres.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { computeObservedHr, CORROBORATION } from '@trainingai/shared/health/observed-hr'
import { setObservedHrDayCacheEnabled, observedHrDayCacheSize } from '@/lib/data/postgres/observed-hr-day-cache'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-00000000a527'
/** UTC+5:30: a local day is not a UTC day. */
const TZ = 'Asia/Kolkata'
const HOUR = 3_600_000

const TODAY = todayInTz(TZ)
const day = (back: number) => shiftDateStr(TODAY, -back)
const dayStart = (back: number) => dateStrMidnightInTz(day(back), TZ).getTime()
const run = (startMs: number, bpm: number, n: number, source = 'ble') =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(startMs + i * 5000), bpm, source }))
type Row = ReturnType<typeof run>[number]

describe.skipIf(!canRun)('daily heart-rate peaks', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let oura: typeof import('@/lib/data/postgres/slices/oura')
  let repo: import('@/lib/data/repository').WorkoutRepository

  const write = (rows: Row[]) =>
    oura.upsertOuraHeartrate(db, USER, rows.map(r => ({ timestamp: r.at, bpm: r.bpm, source: r.source })))
  const peaks = () => repo.getDailyHrPeaks(USER, day(90), TODAY, TZ)

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    db = client.getDb()
    oura = await import('@/lib/data/postgres/slices/oura')
    repo = await (await import('@/lib/data')).getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'battery-peaks-5279@example.com', 'x', $2)
       ON CONFLICT (id) DO NOTHING`, [USER, TZ])
  })

  afterAll(async () => {
    setObservedHrDayCacheEnabled(null)
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = $1`, [USER])
    setObservedHrDayCacheEnabled(true)
  })

  it('puts a workout either side of midnight on its own day, the fifth-highest of each', async () => {
    const midnight = dayStart(5)
    const before = [...run(midnight - 9 * HOUR, 70, 50), ...run(midnight - 60_000, 165, 6), ...run(midnight - 20_000, 190, 4)]
    const after = [...run(midnight + 10_000, 150, 6), ...run(midnight + 9 * HOUR, 72, 50)]
    await write([...before, ...after])
    expect(await peaks()).toEqual([
      { date: day(6), peak: computeObservedHr(before.map(r => r.bpm)).max },
      { date: day(5), peak: computeObservedHr(after.map(r => r.bpm)).max },
    ])
    expect((await peaks())[0].peak).toBe(165)
  })

  it('reads neither the day asked from nor anything before the window, and gives a thin day no peak', async () => {
    await write([
      ...run(dayStart(91) + HOUR, 180, 6), ...run(dayStart(2) + HOUR, 160, CORROBORATION - 1),
      ...run(dayStart(0) + 1000, 175, 6),
    ])
    expect(await peaks()).toEqual([{ date: day(2), peak: null }])
  })

  it('merges sources as the observed profile does', async () => {
    const at = dayStart(3) + 10 * HOUR
    // The strap's bucket wins over the ring's, and an aggregator row beside a device row is not read.
    await write([...run(at, 140, 6, 'chest_strap'), ...run(at + 1, 200, 6), ...run(at + 60_000, 205, 6, 'health_connect')])
    expect(await peaks()).toEqual([{ date: day(3), peak: 140 }])
  })

  it('keeps the answer through today\'s readings and drops it for a later upload of an earlier day', async () => {
    await write(run(dayStart(4) + 10 * HOUR, 150, 6))
    expect(await peaks()).toEqual([{ date: day(4), peak: 150 }])
    await write(run(dayStart(0) + 1000, 175, 6))
    expect(observedHrDayCacheSize()).toBe(1)
    await write(run(dayStart(4) + 18 * HOUR, 172, 6))
    expect(await peaks()).toEqual([{ date: day(4), peak: 172 }])
  })

  it('forgets the kept answer when an account reset removes the heart rate', async () => {
    await write(run(dayStart(4) + 10 * HOUR, 150, 6))
    expect(await peaks()).toEqual([{ date: day(4), peak: 150 }])
    const { resetAccountData } = await import('@/lib/data/postgres/slices/account-deletion')
    expect((await resetAccountData(db, USER, { auditSubjectIds: [] } as never)).deleted).toBe(true)
    expect(await peaks()).toEqual([])
  })
})
