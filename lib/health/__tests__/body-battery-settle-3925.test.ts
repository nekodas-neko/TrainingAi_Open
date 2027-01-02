// #3925 item 1 — a finished day's stored Body Battery is worked out from the whole day.
// Real Postgres (DATABASE_URL), made-up accounts and readings, every day relative to today.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import type { BodyBatteryDailyRow, WorkoutRepository } from '@/lib/data/repository'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const reportServerError = vi.hoisted(() => vi.fn())
const who = vi.hoisted(() => ({ id: '' }))
vi.mock('@/lib/observability', () => ({ reportServerError }))
vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
// The walking-plan settle runs behind the same routes, on its own; nothing here reads it.
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => undefined }))

const TZ = 'Australia/Brisbane'
const OTHER_TZ = 'America/Los_Angeles'
const U = '00000000-0000-4000-8000-000000392501'
const JOB = '00000000-0000-4000-8000-000000392502'
const AWAY = '00000000-0000-4000-8000-000000392503'
const USERS = [[U, TZ], [JOB, TZ], [AWAY, OTHER_TZ]] as const

describe.skipIf(!canRun)('settling finished Body Battery days (#3925)', () => {
  let pool: import('pg').Pool
  let repo: WorkoutRepository
  let settle: typeof import('../body-battery-settle')
  let finishedBodyBatteryDay: typeof import('../body-battery-replay').finishedBodyBatteryDay
  let computeBodyBatteryDay: typeof import('../body-battery-day').computeBodyBatteryDay

  const daysAgo = (n: number, tz: string = TZ) => shiftDateStr(todayInTz(tz), -n)
  const at = (date: string, hour: number, tz: string = TZ) =>
    new Date(dateStrMidnightInTz(date, tz).getTime() + hour * 3_600_000)

  /** A reading every five minutes, stamped as written when it was measured. */
  async function addHr(user: string, date: string, fromH: number, toH: number, bpm: number, tz: string = TZ, writtenAt?: 'now') {
    await pool.query(
      `INSERT INTO oura_heartrate (user_id, timestamp, bpm, source, updated_at)
       SELECT $1, ts, $4, 'chest_strap', ${writtenAt === 'now' ? 'now()' : 'ts'}
         FROM generate_series($2::timestamptz, $3::timestamptz - interval '1 minute', interval '5 minutes') ts
       ON CONFLICT (user_id, timestamp) DO UPDATE SET bpm = excluded.bpm, updated_at = excluded.updated_at`,
      [user, at(date, fromH, tz), at(date, toH, tz), bpm])
  }

  /** A quiet morning and a hard evening, so a part-day snapshot and the whole day differ. */
  async function seedDay(user: string, date: string, tz: string = TZ) {
    await addHr(user, date, 7, 12, 55, tz)
    await addHr(user, date, 12, 18, 80, tz)
    await addHr(user, date, 18, 20, 130, tz)
  }

  /** What the live route stored when the app was last opened at `hour`. */
  async function storeAsReadAt(user: string, date: string, hour: number, tz: string = TZ) {
    const until = at(date, hour, tz)
    const { snapshot } = await computeBodyBatteryDay({ repo, userId: user, tz, date, until, computeReadinessIfMissing: false })
    await repo.upsertBodyBatteryDaily(user, snapshot, until)
    return snapshot
  }

  const whole = async (user: string, date: string, tz: string = TZ) =>
    (await finishedBodyBatteryDay(repo, user, tz, date)).snapshot
  const storedRow = async (user: string, date: string): Promise<BodyBatteryDailyRow | undefined> =>
    (await repo.getBodyBatteryHistory(user, date, date))[0]
  const stamps = async (user: string, date: string) =>
    (await pool.query(`SELECT computed_at, updated_at FROM body_battery_daily WHERE user_id = $1 AND date = $2`, [user, date])).rows[0]

  /** `fn` with the clock `hours` on, so a day settled just now is past its hour. Only Date is faked. */
  async function later<T>(fn: () => Promise<T>, hours = 2): Promise<T> {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + hours * 3_600_000 })
    try { return await fn() } finally { vi.useRealTimers() }
  }
  /** As if every stored row of `user` had been worked out `minutes` ago. */
  const computedAgo = (user: string, minutes: number) => pool.query(
    `UPDATE body_battery_daily SET computed_at = now() - make_interval(mins => $2) WHERE user_id = $1`, [user, minutes])

  /** `repo`, with one method replaced. */
  const withMethod = (name: keyof WorkoutRepository, fn: (...a: unknown[]) => unknown): WorkoutRepository =>
    new Proxy(repo, {
      get(target, prop) {
        if (prop === name) return fn
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })

  async function clear() {
    const ids = USERS.map(u => u[0])
    for (const t of ['body_battery_daily', 'oura_daily_derived', 'oura_heartrate', 'workout_sessions', 'sleep_sessions', 'body_metrics']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids])
    }
  }

  beforeAll(async () => {
    repo = await (await import('@/lib/data')).getRepository()
    pool = (await import('@/lib/data/postgres/client')).getPool()
    settle = await import('../body-battery-settle')
    ;({ finishedBodyBatteryDay } = await import('../body-battery-replay'))
    ;({ computeBodyBatteryDay } = await import('../body-battery-day'))
    for (const [id, tz] of USERS) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
        [id, `settle-${id.slice(-2)}@example.invalid`, tz])
    }
  })
  beforeEach(async () => {
    await clear()
    settle.resetBodyBatterySettleFailures()
    reportServerError.mockClear()
  })
  afterAll(async () => {
    await clear()
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [USERS.map(u => u[0])])
  })

  it('replaces a morning snapshot with the whole day, as the re-derive job does', async () => {
    const day = daysAgo(1)
    for (const user of [U, JOB]) await seedDay(user, day)
    const morning = await storeAsReadAt(U, day, 9)
    await storeAsReadAt(JOB, day, 9)

    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
    const { rederiveBodyBattery } = await import('../rederive-body-battery')
    await rederiveBodyBattery({ repo, userId: JOB, tz: TZ, from: day, to: day, dryRun: false })

    const row = await storedRow(U, day)
    expect(row!.endValue).not.toBe(morning.endValue)
    expect(row).toEqual(await whole(U, day))
    expect(row).toEqual(await storedRow(JOB, day))
  })

  it('leaves today to the live route', async () => {
    const today = daysAgo(0)
    await addHr(U, today, 0, 1, 90)
    await repo.upsertBodyBatteryDaily(U, { ...(await whole(U, today)), endValue: 1 }, at(today, 0))
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
  })

  it('does not write an already settled day again', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)
    const before = await stamps(U, day)

    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    expect(await stamps(U, day)).toEqual(before)
  })

  it('only stamps a day whose recompute matches what is stored', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await repo.upsertBodyBatteryDaily(U, await whole(U, day), at(day, 23))
    const before = await stamps(U, day)

    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
    const after = await stamps(U, day)
    expect(after.updated_at).toEqual(before.updated_at)
    expect(after.computed_at.getTime()).toBeGreaterThan(before.computed_at.getTime())
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
  })

  it('works a settled day out again when heart rate for it arrives late', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)
    const settled = await storedRow(U, day)

    await addHr(U, day, 20, 23, 140, TZ, 'now')
    expect(await later(() => settle.settleBodyBatteryDays(repo, U))).toEqual([day])
    const row = await storedRow(U, day)
    expect(row!.endValue).toBeLessThan(settled!.endValue)
    expect(row).toEqual(await whole(U, day))
  })

  it('works a settled day out again when a workout is added, edited or deleted', async () => {
    const day = daysAgo(2)
    await addHr(U, day, 7, 12, 55)
    await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)
    const without = await storedRow(U, day)

    const { rows: [ws] } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Made up', $2, $3) RETURNING id`,
      [U, at(day, 17), at(day, 18)])
    const { rows: [el] } = await pool.query(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, logged_at) VALUES ($1, 'Made up lift', 4000, $2) RETURNING id`,
      [ws.id, at(day, 17)])
    expect(await later(() => settle.settleBodyBatteryDays(repo, U))).toEqual([day])
    const added = await storedRow(U, day)
    expect(added!.totalDrained).toBeGreaterThan(without!.totalDrained)

    // Past the commit margin, so each change below is what makes the day due.
    const settleMargin = () => pool.query(
      `UPDATE body_battery_daily SET computed_at = now() + interval '3 minutes' WHERE user_id = $1`, [U])
    const releaseMargin = () => pool.query(
      `UPDATE body_battery_daily SET computed_at = now() - interval '1 second' WHERE user_id = $1`, [U])
    await settleMargin()
    expect(await repo.listBodyBatteryDaysToSettle(U, TZ, day, daysAgo(0), new Date(Date.now() + 2 * 3_600_000))).toEqual([])

    await releaseMargin()
    await pool.query(`UPDATE exercise_logs SET volume = 500 WHERE id = $1`, [el.id])
    await later(() => settle.settleBodyBatteryDays(repo, U))
    expect((await storedRow(U, day))!.totalDrained).toBeLessThan(added!.totalDrained)

    await releaseMargin()
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = $1`, [ws.id])
    await later(() => settle.settleBodyBatteryDays(repo, U))
    expect((await storedRow(U, day))!.totalDrained).toBe(without!.totalDrained)
  })

  it('counts a sleep that reaches the server late', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await repo.upsertBodyBatteryDaily(U, await whole(U, day), at(day, 30))
    expect(await repo.listBodyBatteryDaysToSettle(U, TZ, day, daysAgo(0), new Date())).toEqual([])
    await pool.query(
      `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours) VALUES ($1, $2, $3, $4, 7)`,
      [U, day, at(day, -1), at(day, 6)])
    expect(await repo.listBodyBatteryDaysToSettle(U, TZ, day, daysAgo(0), new Date())).toEqual([day])
  })

  it('ends the day at midnight in the person\'s own timezone', async () => {
    const day = daysAgo(2, OTHER_TZ)
    await seedDay(AWAY, day, OTHER_TZ)
    // 23:00 there is already the next day in Brisbane, and still the same day for this person.
    await storeAsReadAt(AWAY, day, 19, OTHER_TZ)
    await pool.query(`UPDATE body_battery_daily SET computed_at = $2 WHERE user_id = $1`, [AWAY, at(day, 23, OTHER_TZ)])

    expect(await settle.settleBodyBatteryDays(repo, AWAY)).toEqual([day])
    expect(await storedRow(AWAY, day)).toEqual(await whole(AWAY, day, OTHER_TZ))
  })

  it('stores nothing from a recompute that lost a read, and reports it once', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    const before = await stamps(U, day)
    const broken = withMethod('getUserGoals', async () => { throw new Error('connection terminated') })

    expect(await settle.settleBodyBatteryDays(broken, U)).toEqual([day])
    // Not retried on the next read, so it cannot hold a slot or report again.
    expect(await settle.settleBodyBatteryDays(broken, U)).toEqual([])
    expect(await stamps(U, day)).toEqual(before)
    expect(reportServerError).toHaveBeenCalledTimes(1)
  })

  it('goes on to the next day when one fails', async () => {
    const [bad, good] = [daysAgo(3), daysAgo(2)]
    for (const d of [bad, good]) { await seedDay(U, d); await storeAsReadAt(U, d, 9) }
    const before = await storedRow(U, bad)
    const badStart = dateStrMidnightInTz(bad, TZ).getTime()
    const broken = withMethod('getHrForWindow', async (...a) => {
      if ((a[1] as Date).getTime() === badStart) throw new Error('boom')
      return repo.getHrForWindow(a[0] as string, a[1] as Date, a[2] as Date)
    })

    await settle.settleBodyBatteryDays(broken, U)
    expect(await storedRow(U, bad)).toEqual(before)
    expect(await storedRow(U, good)).toEqual(await whole(U, good))
    expect(reportServerError).toHaveBeenCalledTimes(1)
  })

  it('creates no row for a day that has none', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    expect(await storedRow(U, day)).toBeUndefined()
  })

  it('keeps a measured day when the recompute has no movement, and does not retry it', async () => {
    const day = daysAgo(2)
    const measured = { ...(await whole(U, day)), endValue: 40, totalDrained: 30, hrSampleCount: 200 }
    await repo.upsertBodyBatteryDaily(U, measured, at(day, 9))
    await settle.settleBodyBatteryDays(repo, U)
    expect(await storedRow(U, day)).toEqual(measured)
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
  })

  it('refuses a part-day read of "today" that lands after the day was settled', async () => {
    const day = daysAgo(1)
    await seedDay(U, day)
    const morning = await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)
    const settled = await storedRow(U, day)

    expect(await repo.upsertBodyBatteryDaily(U, morning, at(day, 23))).toBe(false)
    expect(await storedRow(U, day)).toEqual(settled)
  })

  it('settles a few days a pass, newest first', async () => {
    const days = [5, 4, 3, 2].map(n => daysAgo(n))
    for (const d of days) { await seedDay(U, d); await storeAsReadAt(U, d, 9) }
    const newestFirst = [...days].reverse()
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual(newestFirst.slice(0, 3))
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual(newestFirst.slice(3))
  })

  it('leaves the whole day stored after two passes at once', async () => {
    const day = daysAgo(1)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    await Promise.all([settle.settleBodyBatteryDays(repo, U), settle.settleBodyBatteryDays(repo, U)])
    expect(await storedRow(U, day)).toEqual(await whole(U, day))
  })

  it('runs behind a heart-rate upload for a finished day', async () => {
    const day = daysAgo(1)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    who.id = U
    const { POST } = await import('@/app/api/hr-ingest/route')
    const res = await POST(new Request('http://test/api/hr-ingest', {
      method: 'POST',
      body: JSON.stringify({ samples: [{ at: at(day, 21).getTime(), bpm: 120 }] }),
    }) as never)
    expect(res.status).toBe(200)
    await settle.whenBodyBatterySettleIdle(U)
    expect(await storedRow(U, day)).toEqual(await whole(U, day))
  })

  it('never touches a day before the signed-off model', async () => {
    const { BODY_BATTERY_RESCORE_SIGNED_OFF_FROM: from } = await import('../rederive-body-battery')
    const [before, first] = [shiftDateStr(from, -1), from]
    for (const d of [before, first]) { await seedDay(U, d); await storeAsReadAt(U, d, 9) }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(at(shiftDateStr(from, 2), 12))
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([first])
    } finally {
      vi.useRealTimers()
    }
  })

  describe('a day the app was never opened on (#5358)', () => {
    const addNight = (date: string) => pool.query(
      `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours, deep_sleep_hours, rem_sleep_hours, light_sleep_hours, efficiency)
       VALUES ($1, $2, $3, $4, 7, 1.3, 1.5, 4.2, 90)`, [U, date, at(date, -1), at(date, 6)])
    const addReadiness = (date: string, score: number) => pool.query(
      `INSERT INTO oura_daily_derived (user_id, day, readiness_score) VALUES ($1, $2, $3)`, [U, date, score])
    const due = () => repo.listBodyBatteryDaysToSettle(U, TZ, daysAgo(7), daysAgo(0), new Date())

    it('gets its row from the whole day, starting from its readiness, and is then settled', async () => {
      const day = daysAgo(2)
      await seedDay(U, day)
      await addReadiness(day, 71)
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
      const row = await storedRow(U, day)
      expect(row).toMatchObject({ anchor: 71, anchorSource: 'readiness' })
      expect(row!.hrSampleCount).toBeGreaterThan(0)
      expect(row).toEqual(await whole(U, day))
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    })

    it('starts from the night when there is no readiness', async () => {
      const day = daysAgo(2)
      await seedDay(U, day)
      await addNight(day)
      await settle.settleBodyBatteryDays(repo, U)
      expect(await storedRow(U, day)).toMatchObject({ anchorSource: 'sleep' })
    })

    it('stays without a row when there is no heart rate, or nothing to start from', async () => {
      await addNight(daysAgo(2))          // a night only
      await seedDay(U, daysAgo(3))        // heart rate only
      await addReadiness(daysAgo(4), 60)  // a score only
      await seedDay(U, daysAgo(5))        // heart rate and a deleted night
      await addNight(daysAgo(5))
      await pool.query(`UPDATE sleep_sessions SET deleted_at = now() WHERE user_id = $1 AND date = $2`, [U, daysAgo(5)])
      expect(await due()).toEqual([])
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    })

    it('makes no row from the made-up start of 50: a nap, or a readiness row with no score', async () => {
      const napDay = daysAgo(2), noScore = daysAgo(3)
      await seedDay(U, napDay)
      await pool.query(
        `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours) VALUES ($1, $2, $3, $4, 0.5)`,
        [U, napDay, at(napDay, 14), at(napDay, 14.5)])
      await seedDay(U, noScore)
      await pool.query(`INSERT INTO oura_daily_derived (user_id, day, readiness_score) VALUES ($1, $2, NULL)`, [U, noScore])
      expect(await due()).toEqual([napDay])
      await settle.settleBodyBatteryDays(repo, U)
      expect(await storedRow(U, napDay)).toBeUndefined()
      expect((await whole(U, napDay)).anchorSource).toBe('default')
    })

    it('leaves a day alone for an hour when its heart rate is all from the night', async () => {
      const day = daysAgo(2)
      await addHr(U, day, 1, 5, 50)
      await addNight(day)
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
      expect(await storedRow(U, day)).toBeUndefined()
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
      expect(await later(() => settle.settleBodyBatteryDays(repo, U))).toEqual([day])
    })

    it('leaves today, other people and days before the look-back alone', async () => {
      for (const d of [daysAgo(0), daysAgo(8)]) { await seedDay(U, d); await addReadiness(d, 70) }
      await seedDay(JOB, daysAgo(2))
      await pool.query(`INSERT INTO oura_daily_derived (user_id, day, readiness_score) VALUES ($1, $2, 70)`, [JOB, daysAgo(2)])
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
      expect(await storedRow(JOB, daysAgo(2))).toBeUndefined()
    })

    it('stores nothing when the recompute lost a read', async () => {
      const day = daysAgo(2)
      await seedDay(U, day)
      await addReadiness(day, 70)
      const broken = withMethod('getUserGoals', () => Promise.reject(new Error('made up')))
      expect(await settle.settleBodyBatteryDays(broken, U)).toEqual([day])
      expect(await storedRow(U, day)).toBeUndefined()
    })

    it('takes its place among the days never settled, newest first, three at a time', async () => {
      for (const n of [1, 2, 3, 4]) { await seedDay(U, daysAgo(n)); await addReadiness(daysAgo(n), 70) }
      await storeAsReadAt(U, daysAgo(2), 9)
      expect(await due()).toEqual([1, 2, 3, 4].map(n => daysAgo(n)))
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([1, 2, 3].map(n => daysAgo(n)))
      expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([daysAgo(4)])
    })
  })

  it('takes never-settled days first, then the least recently worked out', async () => {
    const [n2, n5, s3, s4] = [daysAgo(2), daysAgo(5), daysAgo(3), daysAgo(4)]
    for (const d of [n2, n5, s3, s4]) { await seedDay(U, d); await storeAsReadAt(U, d, 9) }
    for (const [d, minutes] of [[s3, 90], [s4, 150]] as const) {
      await pool.query(
        `UPDATE body_battery_daily SET computed_at = now() - make_interval(mins => $3) WHERE user_id = $1 AND date = $2`,
        [U, d, minutes])
      await addHr(U, d, 21, 22, 90, TZ, 'now')
    }
    expect(await repo.listBodyBatteryDaysToSettle(U, TZ, n5, daysAgo(0), new Date(Date.now() - 3_600_000)))
      .toEqual([n2, n5, s4, s3])
  })

  it('works a settled day out again at most once an hour', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)

    await computedAgo(U, 50)
    await addHr(U, day, 20, 23, 140, TZ, 'now')
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    await computedAgo(U, 61)
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
    expect(await storedRow(U, day)).toEqual(await whole(U, day))
  })

  it('still reads an input stamped just before the row was worked out', async () => {
    const day = daysAgo(2)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    await settle.settleBodyBatteryDays(repo, U)
    await computedAgo(U, 120)
    // A transaction that began before the recompute and committed after it.
    await pool.query(
      `INSERT INTO oura_heartrate (user_id, timestamp, bpm, source, updated_at)
       SELECT $1, $2, 140, 'chest_strap', computed_at - interval '1 minute' FROM body_battery_daily WHERE user_id = $1`,
      [U, at(day, 21)])
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([day])
  })

  it('ends the day in the stored timezone whatever the caller\'s session says', async () => {
    const day = daysAgo(2, OTHER_TZ)
    await seedDay(AWAY, day, OTHER_TZ)
    await storeAsReadAt(AWAY, day, 9, OTHER_TZ)
    who.id = AWAY // the mocked session says Brisbane; the account says Los Angeles
    const { POST } = await import('@/app/api/hr-ingest/route')
    const res = await POST(new Request('http://test/api/hr-ingest', {
      method: 'POST',
      body: JSON.stringify({ samples: [{ at: at(day, 21, OTHER_TZ).getTime(), bpm: 120 }] }),
    }) as never)
    expect(res.status).toBe(200)
    await settle.whenBodyBatterySettleIdle(AWAY)
    expect(await storedRow(AWAY, day)).toEqual(await whole(AWAY, day, OTHER_TZ))
  })

  it('reaches yesterday behind the phone\'s health sync, which re-stamps seven days each time', async () => {
    const days = [1, 2, 3, 4, 5, 6, 7].map(n => daysAgo(n))
    for (const d of days) { await seedDay(U, d); await storeAsReadAt(U, d, 9) }
    who.id = U
    const { POST } = await import('@/app/api/sync-health/route')
    const sync = async (extra: object = {}) => {
      const res = await POST(new Request('http://test/api/sync-health', {
        method: 'POST',
        body: JSON.stringify({ dailyMetrics: days.map(date => ({ date, steps: 6000 })), ...extra }),
      }) as never)
      expect(res.status).toBe(200)
      await settle.whenBodyBatterySettleIdle(U)
    }
    const computed = async () => Object.fromEntries(await Promise.all(
      days.map(async d => [d, (await stamps(U, d)).computed_at.getTime()] as const)))

    await sync()
    expect(await storedRow(U, days[0])).toEqual(await whole(U, days[0]))
    const first = await computed()

    await sync()
    await settle.settleBodyBatteryDays(repo, U)
    const all = await computed()
    // The first three were not worked out a second time, and the rest have had their turn.
    for (const d of days.slice(0, 3)) expect(all[d]).toBe(first[d])
    for (const d of days) expect(await storedRow(U, d)).toEqual(await whole(U, d))
    await sync()
    expect(await settle.settleBodyBatteryDays(repo, U)).toEqual([])
    expect(await computed()).toEqual(all)

    // More than an hour on, late heart rate for yesterday is picked up.
    const before = await storedRow(U, days[0])
    await later(() => sync({ heartRateSamples: [21, 22].map(h => ({ at: at(days[0], h).getTime(), bpm: 150 })) }))
    await later(async () => { await settle.settleBodyBatteryDays(repo, U) }, 4)
    expect(await storedRow(U, days[0])).not.toEqual(before)
    expect(await storedRow(U, days[0])).toEqual(await whole(U, days[0]))
  })

  it('runs behind the readiness read', async () => {
    const day = daysAgo(1)
    await seedDay(U, day)
    await storeAsReadAt(U, day, 9)
    who.id = U
    const { GET } = await import('@/app/api/readiness-score/route')
    const res = await GET()
    expect(res.status).toBe(200)
    await settle.whenBodyBatterySettleIdle(U)
    expect(await storedRow(U, day)).toEqual(await whole(U, day))
  })
})
