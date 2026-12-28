// #5236 against the database: the direct query, the kept closed day (`getObservedHrProfileForDay`)
// and a plain restatement of the rule over the same rows must give one answer. Rows are placed
// relative to the user's local day today; every bpm is made up.
//
// Runs only against a real local dev Postgres.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr, toAestDay, todayInTz } from '@trainingai/shared/date-utils'
import { resolveHrProfile, OBSERVED_WINDOW_DAYS } from '@trainingai/shared/health/hr-profile'
import { computeObservedHr, CORROBORATION } from '@trainingai/shared/health/observed-hr'
import { setObservedHrDayCacheEnabled, observedHrQueryCounts } from '@/lib/data/postgres/observed-hr-day-cache'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-00000000a523'
/** UTC+5:30: a local day is not a UTC day. */
const TZ = 'Asia/Kolkata'
const EXPECTED = 180
const HOUR = 3_600_000

const TODAY = todayInTz(TZ)
const dayStart = (back: number) => dateStrMidnightInTz(shiftDateStr(TODAY, -back), TZ).getTime()
/** `n` readings at `bpm`, five seconds apart from `startMs`. */
const run = (startMs: number, bpm: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(startMs + i * 5000), bpm }))
type Row = ReturnType<typeof run>[number]

/** The rule restated over readings, independent of the shipped counting. */
function expectedMax(rows: Row[], from: Date, to: Date, above = EXPECTED): number | null {
  const inside = rows.filter(r => r.at >= from && r.at <= to)
  const perDay = new Map<string, number>()
  for (const r of inside) if (r.bpm > above && r.bpm <= 220) perDay.set(toAestDay(r.at, TZ), (perDay.get(toAestDay(r.at, TZ)) ?? 0) + 1)
  const two = [...perDay.values()].filter(n => n >= CORROBORATION).length >= 2
  return computeObservedHr(inside.filter(r => two || r.bpm <= above).map(r => r.bpm)).max
}

describe.skipIf(!canRun)('the observed maximum needs two days above the expected maximum', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let oura: typeof import('@/lib/data/postgres/slices/oura')
  let repo: import('@/lib/data/repository').WorkoutRepository

  async function seed(rows: Row[]) {
    await pool.query(
      `INSERT INTO oura_heartrate (user_id, timestamp, bpm, source)
       SELECT $1, ts, bpm, 'ble' FROM unnest($2::timestamptz[], $3::int[]) AS t(ts, bpm)
       ON CONFLICT (user_id, timestamp) DO UPDATE SET bpm = excluded.bpm`,
      [USER, rows.map(r => r.at.toISOString()), rows.map(r => r.bpm)])
  }
  const usual = () => [...run(dayStart(30) + 9 * HOUR, 60, 100), ...run(dayStart(12) + 18 * HOUR, 165, 30)]
  const from = () => new Date(dayStart(OBSERVED_WINDOW_DAYS))

  /** Direct and kept-day reads for a window; asserts both equal the restated rule. */
  async function agree(rows: Row[], to = new Date(), start = from()) {
    const direct = await oura.getObservedHrProfile(db, USER, start, to, { expectedMax: EXPECTED, tz: TZ })
    const kept = await oura.getObservedHrProfileForDay(db, USER, start, to, TZ, EXPECTED)
    expect(kept).toEqual(direct)
    expect(direct.max).toBe(expectedMax(rows, start, to))
    return direct
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    db = client.getDb()
    oura = await import('@/lib/data/postgres/slices/oura')
    repo = await (await import('@/lib/data')).getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, date_of_birth) VALUES ($1, 'hr-two-days-5236@example.com', 'x', $2, $3)
       ON CONFLICT (id) DO UPDATE SET date_of_birth = excluded.date_of_birth`,
      [USER, TZ, shiftDateStr(TODAY, -40 * 366)])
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

  it('one false day does not set the profile, and a second day makes it count', async () => {
    await seed([...usual(), ...run(dayStart(20) + 10 * HOUR, 200, 48)])
    let p = await resolveHrProfile(repo, USER, TZ)
    expect(p.estimatedMax).toBe(EXPECTED)
    expect(p.observedMax).toBe(165)
    expect(p.maxHr).toBe(EXPECTED)

    await seed(run(dayStart(8) + 10 * HOUR, 200, CORROBORATION))
    setObservedHrDayCacheEnabled(true)
    p = await resolveHrProfile(repo, USER, TZ)
    expect(p.maxHr).toBe(200)
    expect(p.maxHrSource).toBe('observed')
  })

  it('splits the days at local midnight', async () => {
    const midnight = dayStart(5)
    // Both sides of one local midnight, inside one UTC day: two days.
    const two = [...usual(), ...run(midnight - 60_000, 200, 6), ...run(midnight + 60_000, 200, 6)]
    await seed(two)
    expect((await agree(two)).max).toBe(200)
    // The same readings across a UTC midnight inside one local day: one day.
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = $1`, [USER])
    const utcMidnight = midnight + 5.5 * HOUR
    const one = [...usual(), ...run(utcMidnight - 60_000, 200, 6), ...run(utcMidnight + 60_000, 200, 6)]
    await seed(one)
    setObservedHrDayCacheEnabled(true)
    expect((await agree(one)).max).toBe(165)
  })

  it('counts a day added today beside a closed cached day', async () => {
    const rows = [...usual(), ...run(dayStart(6) + 10 * HOUR, 200, 48)]
    await seed(rows)
    const to = new Date(dayStart(0) + 12 * HOUR)
    expect((await agree(rows, to)).max).toBe(165)
    const fills = observedHrQueryCounts.closedFill
    const today = run(dayStart(0) + HOUR, 195, CORROBORATION)
    await oura.upsertOuraHeartrate(db, USER, today.map(r => ({ timestamp: r.at, bpm: r.bpm, source: 'ble' })))
    // Two days now, so the higher one counts.
    expect((await agree([...rows, ...today], to)).max).toBe(200)
    expect(observedHrQueryCounts.closedFill).toBe(fills)
  })

  it('counts one day once when it straddles the kept part and today\'s read', async () => {
    // The last five minutes of yesterday are read with today's rows.
    const midnight = dayStart(0)
    const rows = [...usual(), ...run(midnight - HOUR, 200, 6), ...run(midnight - 120_000, 200, 6)]
    await seed(rows)
    expect((await agree(rows, new Date(midnight + 12 * HOUR))).max).toBe(165)
  })

  it('falls back when the vouching day leaves the window', async () => {
    const rows = [...usual(), ...run(dayStart(OBSERVED_WINDOW_DAYS) + 10 * HOUR, 200, 6), ...run(dayStart(20) + 10 * HOUR, 200, 48)]
    await seed(rows)
    const noon = dayStart(0) + 12 * HOUR
    expect((await agree(rows, new Date(noon))).max).toBe(200)
    const tomorrow = new Date(dayStart(OBSERVED_WINDOW_DAYS - 1))
    expect((await agree(rows, new Date(noon + 24 * HOUR), tomorrow)).max).toBe(165)
  })

  it('agrees on random days and readings', async () => {
    let s = 5236
    const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n) }
    const answers = new Set<string>()
    for (let pass = 0; pass < 40; pass++) {
      await pool.query(`DELETE FROM oura_heartrate WHERE user_id = $1`, [USER])
      const rows: Row[] = run(dayStart(40) + 9 * HOUR, 60 + rnd(40), 20)
      const bursts = 1 + rnd(5)
      for (let b = 0; b < bursts; b++) {
        // Spread over a few days, some within minutes of local midnight.
        const start = dayStart(rnd(4)) + (rnd(3) === 0 ? -60_000 + rnd(120) * 1000 : (1 + rnd(20)) * HOUR) + b * 977
        rows.push(...run(Math.min(start, Date.now() - HOUR), rnd(5) === 0 ? 230 : 150 + rnd(60), 1 + rnd(9)))
      }
      const unique = [...new Map(rows.map(r => [r.at.getTime(), r])).values()]
      await seed(unique)
      setObservedHrDayCacheEnabled(true)
      answers.add(String((await agree(unique)).max))
    }
    // Guards the fixture: the cases must not all land on one answer.
    expect(answers.size).toBeGreaterThan(5)
  }, 120_000)
})
