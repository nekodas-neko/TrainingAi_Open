// #4548 — a night re-score whose switch-day lookup is lost does everything that does not read the lookup
// (the clears, the readiness clear for today, the Body Battery anchor release) exactly as a healthy
// pass, withholds only the Sleep Score upserts and the readiness scoring, and owes those to the next pass.
//
// Real Postgres (skips without DATABASE_URL), made-up accounts, no model call. Each scenario runs the same
// operation on a CONTROL account that never loses the lookup and on a SUBJECT account whose lookup is
// lost during it, from identical seeded histories; after the next clean pass every derived row, contributor,
// model stamp and Body Battery anchor of the subject must equal the control's. The restart variants
// forget the in-memory list of owed nights (`resetOwedSleepRescore`) and say what is then left, and the
// admin backfill that repairs it is run here too. The clock is faked at one fixed local midday.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import type { WorkoutRepository } from '@/lib/data/repository'
import { partialNightRescore } from '@/lib/health/rescore-nights'

const PINNED_DAY = '2026-11-18'
const lost = vi.hoisted(() => ({ users: new Set<string>(), failFirst: 0 }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000454822', timezone: 'Australia/Brisbane', isAdmin: true } })) }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const CONTROL = '00000000-0000-4000-8000-000000454821'
const SUBJECT = '00000000-0000-4000-8000-000000454822'

describe.skipIf(!canRun)('a lost switch-day lookup in a night re-score (#4548)', () => {
  let pool: import('pg').Pool
  let repo: WorkoutRepository
  const today = PINNED_DAY
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const day2 = shiftDateStr(today, -2)
  const day3 = shiftDateStr(today, -3)

  const snapshot = async (user: string) => ({
    derived: (await pool.query(
      `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
         FROM oura_daily_derived d WHERE user_id = $1 AND day >= $2 ORDER BY day`, [user, shiftDateStr(today, -8)])).rows.map(x => x.r),
    battery: (await pool.query(
      `SELECT date::text AS date, anchor_source, anchor FROM body_battery_daily WHERE user_id = $1 ORDER BY date`, [user])).rows,
  })
  const derivedOn = async (user: string, day: string) =>
    (await pool.query(`SELECT sleep_score, readiness_score, model_versions FROM oura_daily_derived WHERE user_id = $1 AND day = $2`, [user, day])).rows[0] ?? null
  /** The columns of a day's whole derived row (minus ids and write stamps) in which the two accounts differ. */
  const differingColumns = async (day: string) => {
    const row = async (user: string) => (await pool.query(
      `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
         FROM oura_daily_derived d WHERE user_id = $1 AND day = $2`, [user, day])).rows[0]?.r as Record<string, unknown> | undefined
    const [a, b] = [await row(SUBJECT), await row(CONTROL)]
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
    return { subjectHasRow: !!a, columns: [...keys].filter(k => JSON.stringify(a?.[k] ?? null) !== JSON.stringify(b?.[k] ?? null)).sort() }
  }
  const anchorOn = async (user: string, day: string) =>
    (await pool.query(`SELECT anchor_source FROM body_battery_daily WHERE user_id = $1 AND date = $2`, [user, day])).rows[0]?.anchor_source ?? null

  /** One bracketed write for `user`, as the webhook, the reconcile and the partial-night route make it. */
  const pass = async (user: string, write: () => Promise<unknown> = async () => {}, ownerChanged?: (r: never) => string[], lookupLost = false) => {
    const { withNightRescore } = await import('@/lib/health/rescore-nights')
    const { rescoreWithTodayReadiness } = await import('@/lib/health/today-readiness-scorer')
    if (lookupLost) lost.users.add(user)
    try {
      await withNightRescore(rescoreWithTodayReadiness(repo), user, write, ownerChanged as never)
    } finally {
      lost.users.delete(user)
    }
    const { whenBackgroundFinaliseIdle } = await import('../activity-finalise')
    await whenBackgroundFinaliseIdle(user)
  }

  const prime = async (user: string, without?: string) => {
    const { scoreNightForDate } = await import('@/lib/health/rescore-nights')
    const { buildReadinessPayload } = await import('../readiness-payload')
    const { whenBackgroundFinaliseIdle } = await import('../activity-finalise')
    if (without) await pool.query(`UPDATE sleep_sessions SET deleted_at = now() WHERE user_id = $1 AND date = $2`, [user, without])
    const sessions = await repo.listSleepSessions(user, shiftDateStr(today, -40), today)
    for (let i = 7; i >= 0; i--) {
      const d = shiftDateStr(today, -i)
      const scored = scoreNightForDate(sessions, d, TZ)
      if (scored) await repo.upsertOuraDailyDerived(user, d, { sleepScore: scored.score, sleepContributors: scored.contributors, modelVersions: { sleep: scored.modelVersion } })
    }
    await buildReadinessPayload(user, TZ)
    await whenBackgroundFinaliseIdle(user)
    await repo.upsertBodyBatteryDaily(user, {
      date: today, anchor: 72, endValue: 50, dayMin: 40, dayMax: 72, totalCharged: 0, totalDrained: 22, restingHr: 52, hrMax: 180,
      hrMaxObserved: null, hrSampleCount: 300, modelVersion: 'v7', anchorSource: 'readiness',
    })
  }
  const changeNight = (user: string, date: string) => pool.query(
    `UPDATE sleep_sessions SET efficiency = 71, average_hrv_ms = 31, duration_hours = 6.1 WHERE user_id = $1 AND date = $2 AND deleted_at IS NULL`, [user, date])
  const deleteNight = (user: string, date: string) => pool.query(`UPDATE sleep_sessions SET deleted_at = now() WHERE user_id = $1 AND date = $2`, [user, date])
  const restoreNight = (user: string, date: string) => pool.query(`UPDATE sleep_sessions SET deleted_at = NULL WHERE user_id = $1 AND date = $2`, [user, date])
  const markToday = async (user: string) => {
    const id = (await pool.query(`SELECT id FROM sleep_sessions WHERE user_id = $1 AND date = $2 AND deleted_at IS NULL`, [user, today])).rows[0].id as string
    return repo.setPartialNight(user, id, new Date())
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    // The lookup is lost for the accounts in `lost.users`: the real repository's own method rejects, which is
    // what the nights read (`readSwitchDay(this, …)`) and the payload both reach.
    const original = repo.getOuraCloudSwitchDay.bind(repo)
    vi.spyOn(repo, 'getOuraCloudSwitchDay').mockImplementation(async (u: string) => {
      if (lost.failFirst > 0) { lost.failFirst--; throw new Error('connection terminated unexpectedly') }
      if (lost.users.has(u)) throw new Error('connection terminated unexpectedly')
      return original(u)
    })
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    for (const [k, id] of [['control', CONTROL], ['subject', SUBJECT]] as const) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [id])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_admin, is_active) VALUES ($1,$2,'x',$3, true, true)`, [id, `rescore-lost-${k}-4548@example.com`, TZ])
      await seedShadowHistory(pool, id, { end: today, days: 45, tz: TZ, seed: 4560 })
    }
  }, 120_000)
  afterAll(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    if (canRun) for (const id of [CONTROL, SUBJECT]) await pool.query(`DELETE FROM users WHERE id = $1`, [id])
  })
  beforeEach(async () => {
    lost.users.clear(); lost.failFirst = 0
    const { resetOwedSleepRescore } = await import('@/lib/health/rescore-nights')
    resetOwedSleepRescore()
    const { resetWithheldWriteReports } = await import('../withheld-write-report')
    resetWithheldWriteReports()
    for (const id of [CONTROL, SUBJECT]) {
      await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [id])
      await pool.query(`DELETE FROM body_battery_daily WHERE user_id = $1`, [id])
    }
    // Fresh nights for both accounts, identical by construction (same seed).
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    for (const id of [CONTROL, SUBJECT]) {
      await pool.query(`DELETE FROM sleep_sessions WHERE user_id = $1`, [id])
      await seedShadowHistory(pool, id, { end: today, days: 45, tz: TZ, seed: 4560 })
    }
  }, 120_000)

  // ── 1. The owner marks today's night partial while the lookup is lost ─────────────────────────────
  for (const restart of [false, true]) {
    it(`the owner marks today's night partial: the anchor is released at once and rows equal the control's ${restart ? 'after a restart and the next read' : 'after the next clean pass'}`, async () => {
      const mark = (user: string, lookupLost: boolean) =>
        pass(user, () => markToday(user), partialNightRescore as never, lookupLost)
      for (const u of [CONTROL, SUBJECT]) await prime(u)
      expect(await anchorOn(SUBJECT, today)).toBe('readiness')
      await mark(CONTROL, false)
      await pass(CONTROL)
      await mark(SUBJECT, true)
      // Not frozen on the old readiness: released by the lost pass itself, as the control's was.
      expect(await anchorOn(CONTROL, today)).toBe('default')
      expect(await anchorOn(SUBJECT, today)).toBe('default')
      // The Sleep Score is not stored from the lost lookup.
      const { resetOwedSleepRescore } = await import('@/lib/health/rescore-nights')
      if (restart) resetOwedSleepRescore()
      await pass(SUBJECT)
      if (restart) {
        // Nothing owed any more: today's readiness waits for the next read of it, which stores it.
        const { buildReadinessPayload } = await import('../readiness-payload')
        await buildReadinessPayload(SUBJECT, TZ)
        const { whenBackgroundFinaliseIdle } = await import('../activity-finalise')
        await whenBackgroundFinaliseIdle(SUBJECT)
      }
      expect(await snapshot(SUBJECT)).toEqual(await snapshot(CONTROL))
    }, 120_000)
  }

  // ── 2. A night deleted during a lost pass ─────────────────────────────────────────────────────────
  for (const restart of [false, true]) {
    it(`a night deleted during a lost pass loses its Sleep Score at once ${restart ? '(a restart changes nothing)' : ''}and rows equal the control's`, async () => {
      for (const u of [CONTROL, SUBJECT]) await prime(u)
      expect((await derivedOn(SUBJECT, day2))?.sleep_score).not.toBeNull()
      await pass(CONTROL, () => deleteNight(CONTROL, day2))
      await pass(SUBJECT, () => deleteNight(SUBJECT, day2), undefined, true)
      expect((await derivedOn(CONTROL, day2))?.sleep_score ?? null).toBeNull()
      expect((await derivedOn(SUBJECT, day2))?.sleep_score ?? null).toBeNull()
      if (restart) (await import('@/lib/health/rescore-nights')).resetOwedSleepRescore()
      await pass(CONTROL)
      await pass(SUBJECT)
      expect(await snapshot(SUBJECT)).toEqual(await snapshot(CONTROL))
    }, 120_000)
  }

  // ── 3. A finished night changed during a lost pass ────────────────────────────────────────────────
  it('a changed finished night: not scored from the lost lookup; the next clean pass stores exactly the control\'s rows', async () => {
    for (const u of [CONTROL, SUBJECT]) await prime(u)
    const before = (await derivedOn(SUBJECT, day2))?.sleep_score
    await pass(CONTROL, () => changeNight(CONTROL, day2))
    await pass(SUBJECT, () => changeNight(SUBJECT, day2), undefined, true)
    expect((await derivedOn(SUBJECT, day2))?.sleep_score).toBe(before) // nothing stored from the lost lookup
    await pass(CONTROL)
    await pass(SUBJECT)
    expect(await snapshot(SUBJECT)).toEqual(await snapshot(CONTROL))
    expect((await derivedOn(SUBJECT, day2))?.sleep_score).not.toBe(before)
  }, 120_000)

  it('a changed finished night, then a restart: the previous score stays; only the admin backfill repairs it (the reconcile\'s identical re-read does not)', async () => {
    for (const u of [CONTROL, SUBJECT]) await prime(u)
    const before = (await derivedOn(SUBJECT, day2))?.sleep_score
    await pass(CONTROL, () => changeNight(CONTROL, day2))
    await pass(SUBJECT, () => changeNight(SUBJECT, day2), undefined, true)
    ;(await import('@/lib/health/rescore-nights')).resetOwedSleepRescore() // the process restarted
    // The daily Oura reconcile re-reads the same documents inside this same bracket: nothing changed, nothing re-scored.
    await pass(SUBJECT)
    await pass(CONTROL)
    expect((await derivedOn(SUBJECT, day2))?.sleep_score).toBe(before)
    expect((await derivedOn(CONTROL, day2))?.sleep_score).not.toBe(before)
    // What is left is the previous, once-correct score, and the day's readiness and illness fields are as old as
    // it is (they are built on the night too). The admin backfill re-scores the whole row.
    const left = await differingColumns(day2)
    expect(left.columns).toContain('sleep_score')
    expect(left.columns).toEqual(expect.arrayContaining(['readiness_score', 'readiness_contributors', 'illness_score', 'illness_flag']))
    await backfill(SUBJECT, day2, day2)
    expect((await derivedOn(SUBJECT, day2))?.sleep_score).toBe((await derivedOn(CONTROL, day2))?.sleep_score)
    // Every score and field equals the control's; only the arrival stamp (`readinessFilledOnArrival`, in model_versions) is the fill's own.
    expect((await differingColumns(day2)).columns.filter(c => c !== 'model_versions')).toEqual([])
  }, 120_000)

  // ── 4. A finished night that arrived during a lost pass ───────────────────────────────────────────
  it('a finished night arriving during a lost pass: no Sleep Score from the lost lookup; the next clean pass stores the control\'s rows', async () => {
    for (const u of [CONTROL, SUBJECT]) await prime(u, day3)
    expect((await derivedOn(SUBJECT, day3))?.sleep_score ?? null).toBeNull()
    await pass(CONTROL, () => restoreNight(CONTROL, day3))
    await pass(SUBJECT, () => restoreNight(SUBJECT, day3), undefined, true)
    expect((await derivedOn(SUBJECT, day3))?.sleep_score ?? null).toBeNull()
    expect((await derivedOn(CONTROL, day3))?.sleep_score ?? null).not.toBeNull()
    await pass(CONTROL)
    await pass(SUBJECT)
    expect(await snapshot(SUBJECT)).toEqual(await snapshot(CONTROL))
  }, 120_000)

  it('a finished night arriving during a lost pass, then a restart: no row; the admin backfill writes it', async () => {
    for (const u of [CONTROL, SUBJECT]) await prime(u, day3)
    await pass(CONTROL, () => restoreNight(CONTROL, day3))
    await pass(SUBJECT, () => restoreNight(SUBJECT, day3), undefined, true)
    ;(await import('@/lib/health/rescore-nights')).resetOwedSleepRescore()
    await pass(SUBJECT)
    expect((await derivedOn(SUBJECT, day3))?.sleep_score ?? null).toBeNull()
    // The arrived night has no Sleep Score and no readiness for its day (or no row at all) until the backfill.
    const left = await differingColumns(day3)
    expect(left.columns).toContain('sleep_score')
    expect(left.columns).toEqual(expect.arrayContaining(['readiness_score', 'readiness_contributors', 'illness_score', 'illness_flag']))
    await backfill(SUBJECT, day3, day3)
    expect((await derivedOn(SUBJECT, day3))?.sleep_score).toBe((await derivedOn(CONTROL, day3))?.sleep_score)
    expect((await differingColumns(day3)).columns.filter(c => c !== 'model_versions')).toEqual([])
  }, 120_000)

  // ── The retry ─────────────────────────────────────────────────────────────────────────────────────
  it('a lookup lost on the first read only is read again: the pass runs exactly as a healthy one', async () => {
    for (const u of [CONTROL, SUBJECT]) await prime(u)
    await pass(CONTROL, () => changeNight(CONTROL, day2))
    // The write's nights read after it fails once (the before-read, `watchNights`, is made first: let it pass).
    await pass(SUBJECT, async () => { await changeNight(SUBJECT, day2); lost.failFirst = 1 })
    expect(lost.failFirst).toBe(0)
    expect(await snapshot(SUBJECT)).toEqual(await snapshot(CONTROL))
  }, 120_000)

  async function backfill(user: string, from: string, to: string) {
    const { _resetRateLimitL1, _awaitRateLimitFlushes } = await import('@/lib/rate-limit')
    await _awaitRateLimitFlushes(); _resetRateLimitL1()
    const { POST } = await import('@/app/api/admin/backfill-derived-scores/route')
    const { NextRequest } = await import('next/server')
    const res = await POST(new NextRequest(`http://localhost/api/admin/backfill-derived-scores?from=${from}&to=${to}&dryRun=false`, { method: 'POST' }))
    expect(res.status, user).toBe(200)
  }
})
