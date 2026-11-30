// Q-280 — the same hazard Q-214 fixed in one place, proven against a real Postgres at the sites
// that never got it.
//
// Postgres aborts an entire command whose VALUES list hits the same ON CONFLICT row twice
// ("ON CONFLICT DO UPDATE command cannot affect row a second time", SQLSTATE 21000). It is not a
// partial failure: nothing in the batch lands. `error_events` recorded 5,771 hits of it on
// `POST /api/hr-ingest`, each discarding up to 5,000 heart-rate points, until Q-214.
//
// The first test proves the hazard is real rather than assumed — it is the thing every other test
// here says has been fixed. The rest drive the real write functions with a deliberate duplicate.
//
// Runs only against a local dev Postgres; skips in CI's "Tests" job.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000280001')

/**
 * A timestamp `n` days back, derived from the clock rather than written down.
 *
 * **These fixtures used to be `new Date('2026-03-02T00:00:00Z')`, and that was a time bomb with a
 * known detonation date.** `upsertOuraHeartrate` ends with
 * `DELETE FROM oura_heartrate WHERE timestamp < now() - interval '180 days'`, fired unawaited on the
 * first call of the day, so it races the read below. On 2026-08-29 the fixture crossed 180 days and
 * this file began failing on every branch including `main` — the rows were written and then pruned
 * before the SELECT.
 *
 * That is the rule in `CLAUDE.md` verbatim: *a test may hardcode a timestamp only when BOTH sides of
 * the comparison are fixed; the moment one side is the real clock, an absolute date is a time bomb.*
 * `scale-ble-day-keying.test.ts` is the previous instance, and this is the same shape against a
 * retention window rather than an ingest tolerance.
 *
 * Midday, not midnight: a boundary is where an off-by-one stops being visible (Q-356). Two days back
 * leaves 178 days of margin, so node/Postgres clock skew cannot reach it either.
 *
 * The other fixtures in this file stay written down on purpose — `oura_bucket`, `sleep_sessions` and
 * `body_metrics` are compared against nothing but themselves, which is exactly when a fixed date is
 * allowed.
 */
const daysAgo = (n: number, plusSeconds = 0) =>
  new Date(Date.now() - n * 86_400_000 - (new Date().getUTCHours() - 12) * 3_600_000 + plusSeconds * 1000)

describe.skipIf(!canRun)('batch upserts collapse duplicates on the conflict target (Q-280)', () => {
  let pool: import('pg').Pool
  let db: Awaited<ReturnType<typeof import('@/lib/data/postgres/client').getDb>>
  let oura: typeof import('@/lib/data/postgres/slices/oura')
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    oura = await import('@/lib/data/postgres/slices/oura')
    pool = getPool(); db = await getDb()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`,
      [USER, `batch-collapse-${USER}@example.com`],
    )
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    for (const t of ['oura_heartrate', 'oura_bucket', 'sleep_sessions', 'body_metrics']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    }
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  // The guard that stops this file expiring again. `daysAgo` is only safe while it stays well inside
  // the retention horizon, and that horizon is now a constant rather than a SQL literal — so the
  // coupling that was invisible when this broke is asserted instead of remembered. It fires on every
  // run rather than waiting for a date, which is the whole point (the previous instance of this class
  // took `main` red for a day before anyone noticed).
  it('keeps its heart-rate fixtures well inside the prune horizon', async () => {
    const { HR_RETENTION_DAYS } = await import('@/lib/data/postgres/slices/oura')
    for (const n of [2, 3]) {
      const ageDays = (Date.now() - daysAgo(n).getTime()) / 86_400_000
      expect(ageDays, `a ${n}-day fixture`).toBeLessThan(HR_RETENTION_DAYS / 2)
    }
  })

  // The premise. If this ever stops throwing, every collapse below is dead weight and should go.
  it('Postgres really does reject the WHOLE batch on a repeated conflict target', async () => {
    const at = daysAgo(3)
    await expect(pool.query(
      `INSERT INTO oura_heartrate (user_id, timestamp, bpm) VALUES ($1,$2,60), ($1,$2,61)
       ON CONFLICT (user_id, timestamp) DO UPDATE SET bpm = excluded.bpm`,
      [USER, at],
    )).rejects.toMatchObject({ code: '21000' })
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM oura_heartrate WHERE user_id = $1 AND timestamp = $2`, [USER, at])
    expect(rows[0].n).toBe(0) // not "one of them landed" — nothing did
  })

  it('upsertOuraHeartrate keeps the batch and takes the last value', async () => {
    const at = daysAgo(2)
    const other = daysAgo(2, 5)
    await oura.upsertOuraHeartrate(db, USER, [
      { timestamp: at, bpm: 60, source: 'ble' },
      { timestamp: other, bpm: 99, source: 'ble' }, // the sibling a 21000 would have taken down
      { timestamp: at, bpm: 61, source: 'ble' },
    ])
    const { rows } = await pool.query(
      `SELECT timestamp, bpm FROM oura_heartrate WHERE user_id = $1 AND timestamp >= $2 ORDER BY timestamp`,
      [USER, at])
    expect(rows.map(r => r.bpm)).toEqual([61, 99])
  })

  it('upsertOuraBucket keeps the batch, and does not merge distinct tiers', async () => {
    const bucket = (tier: string, ms: number, hrMean: number) => ({
      tier, bucketStartMs: ms, bucketStartDs: ms / 100, localDate: '2026-03-03',
      hrMean, hrMin: null, hrMax: null, hrvRmssdMs: null, spo2Pct: null, perfusionIndex: null,
      skinTempC: null, metMean: null, metMinutes: null, motionMad: null, ibiMs: null, sampleCount: 1,
    })
    const ms = Date.UTC(2026, 2, 3)
    await oura.upsertOuraBucket(db, USER, [
      bucket('5m', ms, 50),
      bucket('1h', ms, 55), // same instant, different tier — a distinct row, must survive
      bucket('5m', ms, 51),
    ])
    const { rows } = await pool.query(
      `SELECT tier, hr_mean FROM oura_bucket WHERE user_id = $1 ORDER BY tier`, [USER])
    expect(rows).toEqual([{ tier: '1h', hr_mean: 55 }, { tier: '5m', hr_mean: 51 }])
  })

  // The rank-merge arm keeps a stored value when the incoming one is NULL, so the collapse must
  // too — plain last-wins would let the second fragment of a re-segmented night blank the first's
  // HRV, which is a silent loss rather than a visible failure.
  it('upsertOuraSleep collapses a repeated sleep_start without dropping fields', async () => {
    const start = new Date('2026-03-03T13:00:00Z')
    const end = new Date('2026-03-03T21:00:00Z')
    await oura.upsertOuraSleep(db, USER, [
      { date: '2026-03-04', sleepStart: start, sleepEnd: end, durationHours: 8, averageHrvMs: 55 },
      { date: '2026-03-04', sleepStart: start, sleepEnd: end, durationHours: 7.5, averageHrvMs: null },
    ], 'oura_ble')
    const { rows } = await pool.query(
      `SELECT duration_hours, average_hrv_ms FROM sleep_sessions WHERE user_id = $1`, [USER])
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].duration_hours)).toBe(7.5)  // later non-null wins
    expect(rows[0].average_hrv_ms).toBe(55)           // later null does not erase
  })

  it('upsertBodyMetrics collapses a repeated date without dropping fields', async () => {
    await repo.upsertBodyMetrics(USER, [
      { date: '2026-03-05', weightKg: 80, steps: 9000 },
      { date: '2026-03-05', weightKg: 81 },
    ], 'manual')
    const { rows } = await pool.query(
      `SELECT weight_kg, steps FROM body_metrics WHERE user_id = $1 AND date = '2026-03-05'`, [USER])
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].weight_kg)).toBe(81)
    expect(rows[0].steps).toBe(9000) // the field the second row did not carry
  })

  /**
   * RV-177 deleted `logSets` and `logExerciseWithId` — adapter methods with no production caller
   * and no place on the repository interface. Two cases here drove `logSets`, so they went with it.
   *
   * They are replaced rather than dropped, because they were not redundant: `logSets` collapsed on
   * `set_number`, while the LIVE write path — `logExerciseAndSets`, which is what a completed
   * workout actually calls — collapses on `set.id`. A different conflict target, and it had no
   * direct test of its own. So this moves the coverage off dead code and onto the live key.
   */
  it('logExerciseAndSets collapses a repeated set id and keeps the rest of the batch', async () => {
    const dupId = crypto.randomUUID()
    const { setLogs } = await repo.logExerciseAndSets(
      USER,
      {
        workoutSessionId: (await (async () => {
          const { rows: [ws] } = await pool.query(
            `INSERT INTO workout_sessions (user_id, session_name, started_at)
             VALUES ($1, 'Collapse Live', now()) RETURNING id`, [USER])
          return ws.id as string
        })()),
        exerciseName: 'Collapse Live Bench',
        muscleGroups: ['chest'],
        loggedAt: new Date(),
      } as never,
      [
        { id: dupId, setNumber: 1, weightKg: 100, reps: 5, useFor1rm: true },
        { id: crypto.randomUUID(), setNumber: 2, weightKg: 105, reps: 5, useFor1rm: true },
        { id: dupId, setNumber: 1, weightKg: 102, reps: 4, useFor1rm: true },
      ] as never,
    )

    // The whole batch survives — the 21000 this file exists for would have lost all three.
    expect(setLogs).toHaveLength(2)

    // Last write wins on the repeated id, and the untouched set is unchanged.
    const { rows } = await pool.query(
      `SELECT id, set_number, weight_kg FROM set_logs WHERE id = ANY($1::uuid[]) ORDER BY set_number`,
      [setLogs.map(sl => sl.id)])
    expect(rows.map(r => Number(r.weight_kg))).toEqual([102, 105])

    // And the returned ids line up with what was stored — `.returning()` is zipped by index, so a
    // collapse done inline would shift every set after the duplicate onto the wrong row.
    for (const sl of setLogs as { id: string; setNumber: number }[]) {
      const stored = rows.find(r => r.id === sl.id)
      expect(stored, `returned an id that is not in set_logs: ${sl.id}`).toBeDefined()
      expect(stored!.set_number).toBe(sl.setNumber)
    }
  })
})
