// #4548 finding 10 — Body Battery stored a day's snapshot with the exercise drain, goals, treadmill
// steps, readiness anchor or stress drain lost to a read that failed once.
//
// Whole route, real Postgres (DATABASE_URL), made-up account, clock held at local midday. One
// repository read, by name, fails once per scenario. The rules this pins:
//   - a healthy pass: the answer and the stored `body_battery_daily` row are byte-identical to what
//     `main` produced (the `.expected.json` next to this file was captured on `main`), and carry no
//     `degraded` key;
//   - a pass that lost a read answers (marked, sorted, only then) and stores NOTHING;
//   - the next clean pass stores exactly what a never-failed pass stores;
//   - a person with no workouts, goals or treadmill logs is never marked and always stores;
//   - a failed write is reported once and does not mark the answer.
// No model is involved. Made-up numbers only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { readFileSync, writeFileSync } from 'node:fs'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045480a1'
const U_EMPTY = '00000000-0000-4000-8000-0000045480a2'
const U_CONTROL = '00000000-0000-4000-8000-0000045480a3'
const GOLDEN = new URL('./lost-reads-not-stored-4548.expected.json', import.meta.url).pathname
const GOLDEN_BUILD = new URL('./lost-readiness-build-4548.expected.json', import.meta.url).pathname

const who = vi.hoisted(() => ({ id: '' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const signals = vi.hoisted(() => ({ base: 0 }))
// One named repository read rejects once; every other call goes to the real repository.
const failOnce = vi.hoisted(() => ({ method: null as string | null, hits: 0 }))
// Every repository call the route makes, so a read can wait for its fire-and-forget writes (the Body Battery
// row is stored without the answer waiting on it) instead of guessing how long they take under load.
const inFlight = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      if (name === 'getOuraDaytimeSignals') {
        // The stress branch needs ring-clock-decoded signals; this one read is overridden to reach it.
        return async () => ({
          temp: Array.from({ length: 12 }, (_, i) => ({ tsMs: signals.base + i * 900_000, valueC: 36.4 })),
          met: Array.from({ length: 12 }, (_, i) => ({ tsMs: signals.base + i * 900_000, value: 1.2 })),
        })
      }
      return (...args: unknown[]) => {
        if (failOnce.method === name) {
          failOnce.method = null
          failOnce.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        const result = (value as (...a: unknown[]) => unknown).apply(target, args)
        if (result instanceof Promise) inFlight.calls.push(result)
        return result
      }
    },
  })
  return { ...actual, getRepository: async () => wrap(await actual.getRepository()), getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync()) }
})

// The stress builder is real, or throws once (the production fault of TN-4).
const stress = vi.hoisted(() => ({ throwOnce: false }))
vi.mock('@/lib/health/daytime-stress', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/health/daytime-stress')>()
  return {
    ...actual,
    buildDaytimeStressSeriesFromModel: (...a: Parameters<typeof actual.buildDaytimeStressSeriesFromModel>) => {
      if (stress.throwOnce) { stress.throwOnce = false; throw new Error('daytime-stress: constants not set') }
      return actual.buildDaytimeStressSeriesFromModel(...a)
    },
  }
})
// The on-demand readiness build: the real one, or it throws once.
const readiness = vi.hoisted(() => ({ throwOnce: false }))
vi.mock('@/lib/health/readiness-payload', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/health/readiness-payload')>()
  return {
    ...actual,
    buildReadinessPayload: (...a: Parameters<typeof actual.buildReadinessPayload>) => {
      if (readiness.throwOnce) { readiness.throwOnce = false; return Promise.reject(new Error('readiness read lost')) }
      return actual.buildReadinessPayload(...a)
    },
  }
})

describe.skipIf(!canRun)('Body Battery is not stored from a lost read (#4548)', () => {
  let pool: import('pg').Pool
  let today: string
  let mid: Date
  const MIDNIGHT_KEYS = new Set(['t', 'wakeTime'])

  const seed = async (id: string, full: boolean) => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [id])
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, steps_goal, steps_goal_type) VALUES ($1,$2,'x',$3,$4,$5)`,
      [id, `bb-4548-${id}@example.com`, TZ, full ? 9000 : null, full ? 'daily' : null])
    const { shiftDateStr } = await import('@trainingai/shared/date-utils')
    await pool.query(
      `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours, efficiency, onset_latency_sec)
       VALUES ($1,$2,$3,$4,8,92,720)`,
      [id, today, new Date(mid.getTime() - 2 * 3_600_000), new Date(mid.getTime() + 6 * 3_600_000)])
    for (let i = 0; i < 14; i++) {
      await pool.query(
        `INSERT INTO body_metrics (user_id, date, hrv_ms, resting_heart_rate, steps) VALUES ($1,$2,$3,$4,$5)`,
        [id, shiftDateStr(today, -i), 60 + (i % 3), 52 + (i % 2), i === 0 ? 2500 : 7000])
    }
    for (let m = 0; m < 240; m += 5) {
      await pool.query(`INSERT INTO oura_heartrate (user_id, timestamp, bpm, source) VALUES ($1,$2,$3,'ble')`,
        [id, new Date(mid.getTime() + (7 * 60 + m) * 60_000), 68 + (m % 25)])
    }
    if (!full) return
    await pool.query(
      `INSERT INTO oura_daytime_hrv_model (user_id, intercept, hr_coef, temp_coef, residual_std, n_samples) VALUES ($1,40,-0.3,1.2,5,500)`, [id])
    // One finished lift this morning, no heart-rate cover of its own, so the exercise drain applies.
    const at = new Date(mid.getTime() + 5 * 3_600_000)
    const ws = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Made Up Upper',$2,$3) RETURNING id`,
      [id, at, new Date(at.getTime() + 3_000_000)])).rows[0].id as string
    const log = (await pool.query(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, muscle_groups, logged_at, estimated_1rm, volume) VALUES ($1,'Made Up Press',ARRAY['chest'],$2,100,1920) RETURNING id`,
      [ws, at])).rows[0].id as string
    for (let n = 1; n <= 4; n++) await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,60,8)`, [log, n])
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, steps) VALUES ($1,$2,'treadmill','Made up treadmill',30,2400)`, [id, today])
    // A stored readiness for today, so the on-demand build is not entered unless a scenario drops it.
    await pool.query(
      `INSERT INTO oura_daily_derived (user_id, day, readiness_score) VALUES ($1,$2,72)`, [id, today])
  }

  holdClockAtMiddayOf(todayInTz(TZ), TZ)
  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { todayMidnightUtc } = await import('@trainingai/shared/date-utils')
    pool = getPool()
    today = todayInTz(TZ)
    mid = todayMidnightUtc(TZ)
    signals.base = Date.now() - 3 * 3_600_000
    await seed(U, true)
    await seed(U_EMPTY, false)
    await seed(U_CONTROL, true)
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, U_EMPTY, U_CONTROL]])
  })

  beforeEach(async () => {
    who.id = U
    failOnce.method = null; failOnce.hits = 0
    stress.throwOnce = false; readiness.throwOnce = false
    await pool.query(`DELETE FROM body_battery_daily WHERE user_id = ANY($1)`, [[U, U_EMPTY, U_CONTROL]])
    await pool.query(`DELETE FROM error_events WHERE user_id = ANY($1)`, [[U, U_EMPTY, U_CONTROL]])
    ;(await import('@/lib/health/withheld-write-report')).resetWithheldWriteReports()
  })

  // The answer and the row with the day's absolute times made relative to local midnight, so the
  // comparison does not depend on which day the suite runs.
  const rel = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(rel)
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) =>
        [k, MIDNIGHT_KEYS.has(k) && typeof x === 'number' ? x - mid.getTime() : rel(x)]))
    }
    return v
  }
  const storedRows = async (id = U) => (await pool.query(
    `SELECT anchor, anchor_source, end_value, day_min, day_max, total_charged, total_drained, resting_hr, hr_max,
            hr_max_observed, hr_sample_count, model_version FROM body_battery_daily WHERE user_id = $1 AND date = $2`,
    [id, today])).rows
  const read = async () => {
    const { GET } = await import('../route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    // The write-through is fire-and-forget: let it land before looking at the table. Wait for every repository
    // call the pass started (a write issued after another settles is caught by the next round).
    const { flushPendingReports } = await import('@/lib/observability')
    for (let round = 0; round < 5 && inFlight.calls.length > 0; round++) {
      await Promise.allSettled(inFlight.calls.splice(0))
      await new Promise(r => setTimeout(r, 0))
    }
    await flushPendingReports()
    await new Promise(r => setTimeout(r, 150))
    return body as Record<string, unknown>
  }

  it('a healthy pass is byte-identical to main: the answer and the stored row, and no degraded key', async () => {
    const body = await read()
    expect('degraded' in body).toBe(false)
    const rows = await storedRows()
    expect(rows).toHaveLength(1)
    const actual = JSON.stringify({ answer: rel(body), row: rows[0] }, null, 2)
    // To re-capture on `main`: set CAPTURE_4548_GOLDEN to a temp path and copy the file over the .expected.json.
    if (process.env.CAPTURE_4548_GOLDEN) writeFileSync(process.env.CAPTURE_4548_GOLDEN, actual + '\n')
    if (!process.env.CAPTURE_4548_GOLDEN) expect(actual).toBe(readFileSync(GOLDEN, 'utf8').trimEnd())
  })

  // A scenario per read the card used to lose silently. `lose` arms the failure; `name` is what the
  // answer names.
  const scenarios: { name: string; lose: () => Promise<void> | void }[] = [
    { name: 'workouts', lose: () => { failOnce.method = 'getWorkoutSessionsFrom' } },
    { name: 'goals', lose: () => { failOnce.method = 'getUserGoals' } },
    { name: 'treadmill steps', lose: () => { failOnce.method = 'listActivityLogs' } },
    { name: 'daytime stress', lose: () => { stress.throwOnce = true } },
    { name: 'readiness', lose: async () => { await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U]); readiness.throwOnce = true } },
  ]

  for (const sc of scenarios) {
    it(`${sc.name} lost once: the answer is marked, nothing is stored, the next clean pass stores what a never-failed pass stores`, async () => {
      // What a never-failed pass stores (readiness: built on demand by that pass, as it would be).
      if (sc.name === 'readiness') await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])
      const clean = await read()
      const cleanRow = await storedRows()
      expect(cleanRow).toHaveLength(1)
      await pool.query(`DELETE FROM body_battery_daily WHERE user_id = $1`, [U])
      if (sc.name === 'readiness') await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])

      await sc.lose()
      const lost = await read()
      expect(lost.degraded).toEqual([sc.name])
      expect(await storedRows()).toEqual([])        // nothing stored from the pass that lost it
      const asked = failOnce.hits + (stress.throwOnce ? 0 : 1)
      expect(asked).toBeGreaterThan(0)              // the scenario really hit the read it names

      const next = await read()
      expect('degraded' in next).toBe(false)
      expect(await storedRows()).toEqual(cleanRow)  // exactly what the never-failed pass stored
      expect(rel(next)).toEqual(rel(clean))
    })
  }

  // The on-demand readiness build (no readiness row for today, no snapshot): the payload answers, marked, when a
  // read behind its stored row is lost, and stores no row. Body Battery must not read that as "no readiness
  // yet" and store a provisional sleep-score anchor: it names `readiness` lost, stores nothing, and the next
  // clean open anchors on readiness and stores exactly what an account that never failed stores.
  const clearDay = async (id: string) => {
    await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [id])
    await pool.query(`DELETE FROM body_battery_daily WHERE user_id = $1`, [id])
  }
  const storedReadiness = async (id: string) => (await pool.query(
    `SELECT readiness_score FROM oura_daily_derived WHERE user_id = $1 AND readiness_score IS NOT NULL`, [id])).rows
  const anchorSource = async (id: string) => (await storedRows(id))[0]?.anchor_source

  it('a healthy open with no readiness row yet builds it, anchors on readiness and carries no mark (as main does)', async () => {
    who.id = U_CONTROL
    await clearDay(U_CONTROL)
    const body = await read()
    expect('degraded' in body).toBe(false)
    expect(await anchorSource(U_CONTROL)).toBe('readiness')
    expect(await storedReadiness(U_CONTROL)).toHaveLength(1)
    const rows = await storedRows(U_CONTROL)
    const actual = JSON.stringify({ answer: rel(body), row: rows[0] }, null, 2)
    // To re-capture on `main`: set CAPTURE_4548_GOLDEN to a temp path and copy the file over the .expected.json.
    if (process.env.CAPTURE_4548_GOLDEN) writeFileSync(process.env.CAPTURE_4548_GOLDEN, actual + '\n')
    else expect(actual).toBe(readFileSync(GOLDEN_BUILD, 'utf8').trimEnd())
  })

  for (const [method, name] of [['getRecoveryContributors', 'recovery contributors'], ['getOvernightRecoveryHours', 'overnight recovery']] as const) {
    it(`${name} lost behind the on-demand readiness build: marked \`readiness\`, nothing stored, the next clean open equals a never-failed account's`, async () => {
      if (process.env.CAPTURE_4548_GOLDEN) return
      who.id = U_CONTROL
      await clearDay(U_CONTROL)
      const control = await read()
      const controlRow = await storedRows(U_CONTROL)
      expect(controlRow).toHaveLength(1)
      expect(controlRow[0].anchor_source).toBe('readiness')

      who.id = U
      await clearDay(U)
      failOnce.method = method
      const lost = await read()
      expect(failOnce.hits, `${method} was failed`).toBe(1)
      expect(lost.degraded).toEqual(['readiness'])
      expect(await storedRows(U)).toEqual([])          // no provisional sleep-anchored row
      expect(await storedReadiness(U)).toEqual([])     // and the payload stored no readiness row either

      const next = await read()
      expect('degraded' in next).toBe(false)
      expect(await anchorSource(U)).toBe('readiness')
      expect(await storedRows(U)).toEqual(controlRow)
      expect(rel(next)).toEqual(rel(control))
    })
  }

  // The other side of the rule above: only a read the readiness ROW is built on counts. The payload also
  // names reads it deliberately stores through (doses are context, never an input to the score); one of
  // those lost behind the build leaves this card exactly as a clean open: unmarked, anchored on readiness,
  // its row stored.
  it('a lost read the readiness row is not built on (doses) behind the on-demand build: unmarked and stored like a clean open', async () => {
    if (process.env.CAPTURE_4548_GOLDEN) return
    who.id = U_CONTROL
    await clearDay(U_CONTROL)
    const control = await read()
    const controlRow = await storedRows(U_CONTROL)
    expect(controlRow).toHaveLength(1)

    who.id = U
    await clearDay(U)
    failOnce.method = 'listDoseEvents'
    const body = await read()
    expect(failOnce.hits, 'listDoseEvents was failed').toBe(1)
    expect('degraded' in body).toBe(false)
    expect(await anchorSource(U)).toBe('readiness')
    expect(await storedReadiness(U)).toHaveLength(1)
    expect(await storedRows(U)).toEqual(controlRow)
    expect(rel(body)).toEqual(rel(control))
  })

  it('two reads lost in one pass are both named, sorted, and still nothing is stored', async () => {
    failOnce.method = 'getWorkoutSessionsFrom'
    stress.throwOnce = true
    const body = await read()
    expect(body.degraded).toEqual(['daytime stress', 'workouts'])
    expect(await storedRows()).toEqual([])
  })

  it('a withheld write leaves one report per person and day, naming the lost reads; a clean pass leaves none', async () => {
    const { flushPendingReports } = await import('@/lib/observability')
    const reports = async () => {
      await flushPendingReports()
      return (await pool.query(`SELECT message FROM error_events WHERE user_id = $1 AND url = 'body-battery:lost-read'`, [U])).rows as { message: string }[]
    }
    // A lasting fault: three passes in a row lose the workouts read.
    for (let i = 0; i < 3; i++) {
      failOnce.method = 'getWorkoutSessionsFrom'
      expect((await read()).degraded).toEqual(['workouts'])
    }
    expect(await storedRows()).toEqual([])
    const lost = await reports()
    expect(lost).toHaveLength(1)
    expect(lost[0].message).toContain('body-battery not stored for ' + today)
    expect(lost[0].message).toContain('workouts')
    // The next clean pass stores, and reports nothing more.
    expect('degraded' in (await read())).toBe(false)
    expect(await storedRows()).toHaveLength(1)
    expect(await reports()).toHaveLength(1)
    // A never-failed day reports nothing at all.
    await pool.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM body_battery_daily WHERE user_id = $1`, [U])
    ;(await import('@/lib/health/withheld-write-report')).resetWithheldWriteReports()
    await read()
    expect(await reports()).toEqual([])
  })

  it('a person with no workouts, goals or treadmill logs is never marked and always stores', async () => {
    who.id = U_EMPTY
    const body = await read()
    expect('degraded' in body).toBe(false)
    expect(await storedRows(U_EMPTY)).toHaveLength(1)
  })

  it('a failed write is reported once and does not mark the answer', async () => {
    failOnce.method = 'upsertBodyBatteryDaily'
    const body = await read()
    expect('degraded' in body).toBe(false)
    expect(failOnce.hits).toBe(1)
    expect(await storedRows()).toEqual([])
    const { flushPendingReports } = await import('@/lib/observability')
    await flushPendingReports()
    const rows = (await pool.query(`SELECT url FROM error_events WHERE user_id = $1 AND url = '/api/body-battery#store'`, [U])).rows
    expect(rows).toHaveLength(1)
  })

  it("the installed phone's own schema reads a marked answer as it reads the same answer unmarked", async () => {
    const healthy = await read()
    failOnce.method = 'getWorkoutSessionsFrom'
    const marked = await read()
    expect(marked.degraded).toEqual(['workouts'])
    expect(await expectPhoneReadsMarked('body-battery', healthy, marked)).toBe(true)
  })
})
