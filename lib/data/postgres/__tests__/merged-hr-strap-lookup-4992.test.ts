// #4992 — which rows `mergeHrSources` reads is decided in SQL by `mergedHrRowIsRead`, and the
// strap half of it changed from one index probe per row to one set of time ranges read once.
//
// **The rows chosen must not change by one**, because they set heart-rate zones and feed scores. So
// the old condition is kept here verbatim and both run over the same made-up rows, compared row by
// row rather than by count.
//
// Needs a Postgres (DATABASE_URL); skips without one.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { sql, type SQL } from 'drizzle-orm'
import { AGGREGATOR_HR_SOURCES, AGGREGATOR_COVER_MS } from '@trainingai/shared/health/hr-window-merge'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-00000000a992'
const OTHER = '00000000-0000-4000-8000-00000000b992'
/** A whole 10-second boundary, midday UTC two days ago: `pruneHeartrate`, which other test files run on the same
 *  database, deletes rows past 180 days, so a fixed date would lose them mid-test. */
const BASE = Math.floor(Date.now() / 86_400_000 - 2) * 86_400_000 + 43_200_000
const at = (sec: number) => new Date(BASE + sec * 1000)

type Row = [sec: number, source: string | null]
type Span = { from: Date; to: Date }

/** The condition as it was before #4992. */
function oldRowIsRead(userId: string, from: Date, to: Date): SQL {
  const aggregators = sql.join(AGGREGATOR_HR_SOURCES.map(a => sql`${a}`), sql`, `)
  const coverSec = AGGREGATOR_COVER_MS / 1000
  return sql`(COALESCE(h.source, '') NOT IN (${aggregators}) OR NOT EXISTS (
          SELECT 1 FROM oura_heartrate dv
          WHERE dv.user_id = ${userId}
            AND COALESCE(dv.source, '') NOT IN (${aggregators})
            AND dv.timestamp >= ${from} AND dv.timestamp <= ${to}
            AND dv.timestamp >= h.timestamp - make_interval(secs => ${coverSec}::float8)
            AND dv.timestamp <= h.timestamp + make_interval(secs => ${coverSec}::float8)
        ))
        AND (h.source = 'chest_strap' OR NOT EXISTS (
          SELECT 1 FROM oura_heartrate st
          WHERE st.user_id = ${userId}
            AND st.source = 'chest_strap'
            AND st.timestamp >= ${from} AND st.timestamp <= ${to}
            AND st.timestamp >= to_timestamp(floor(extract(epoch FROM h.timestamp) / 10) * 10)
            AND st.timestamp <  to_timestamp(floor(extract(epoch FROM h.timestamp) / 10) * 10 + 10)
        ))`
}

/** Deterministic pseudo-random rows, dense enough that buckets are often shared. */
function scatter(seed: number, n: number): Row[] {
  const sources = ['ble', 'ble', 'chest_strap', 'health_connect', 'apple_health', null]
  let x = seed
  const next = (m: number) => { x = (x * 48271) % 2147483647; return x % m }
  return Array.from({ length: n }, () => [next(2_400_000) / 1000, sources[next(sources.length)]] as Row)
}

describe.skipIf(!canRun)('mergedHrRowIsRead — the strap set lookup reads the same rows (#4992)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let oura: typeof import('@/lib/data/postgres/slices/oura')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    db = client.getDb()
    oura = await import('@/lib/data/postgres/slices/oura')
    for (const [id, tag] of [[USER, 'one'], [OTHER, 'two']] as const) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`, [id, `strap4992-${tag}@example.com`])
    }
  })

  afterAll(async () => {
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = ANY($1)`, [[USER, OTHER]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[USER, OTHER]])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = ANY($1)`, [[USER, OTHER]])
  })

  async function seed(input: Row[], userId = USER) {
    const rows = [...new Map(input.map(r => [at(r[0]).getTime(), r])).values()]
    await pool.query(
      `INSERT INTO oura_heartrate (user_id, timestamp, bpm, source)
       SELECT $1, ts, 100, src FROM unnest($2::timestamptz[], $3::text[]) AS t(ts, src)
       ON CONFLICT (user_id, timestamp) DO UPDATE SET source = excluded.source`,
      [userId, rows.map(r => at(r[0]).toISOString()), rows.map(r => r[1])],
    )
  }

  async function read(userId: string, rows: Span, condition: SQL): Promise<string[]> {
    const res = await db.execute<{ t: string }>(sql`
      SELECT h.timestamp::text AS t FROM oura_heartrate h
      WHERE h.user_id = ${userId} AND h.timestamp >= ${rows.from} AND h.timestamp <= ${rows.to}
        AND ${condition}
      ORDER BY h.timestamp`)
    return (res as unknown as { rows: { t: string }[] }).rows.map(r => r.t)
  }

  /** Both conditions over the same rows, for both accounts, for the whole window and for every
   *  slice — the day cache reads slices, and the strap set is narrowed to the slice. */
  async function sameRows(window: Span, slices: Span[] = []): Promise<number> {
    let whole = 0
    for (const userId of [USER, OTHER]) {
      for (const rows of [window, ...slices]) {
        const before = await read(userId, rows, oldRowIsRead(userId, window.from, window.to))
        const after = await read(userId, rows, oura.mergedHrRowIsRead(userId, window.from, window.to, rows))
        expect(after).toEqual(before)
        if (userId === USER && rows === window) whole = after.length
      }
    }
    return whole
  }

  const WINDOW: Span = { from: at(0), to: at(2400) }
  const ring = (secs: number[]): Row[] => secs.map(s => [s, 'ble'])

  it('no strap rows: everything is read', async () => {
    await seed([...ring([0, 9.999, 10, 500]), [501, null]])
    expect(await sameRows(WINDOW)).toBe(5)
  })

  it('all strap rows: everything is read', async () => {
    await seed([0, 0.5, 9.999, 10, 700].map(s => [s, 'chest_strap'] as Row))
    expect(await sameRows(WINDOW)).toBe(5)
  })

  it('bucket edges, null sources, and another account\'s strap', async () => {
    await seed([
      // A strap row mid-bucket takes both ends of its bucket, to the microsecond, and no more.
      [99.999, 'ble'], [100, 'ble'], [105, 'chest_strap'], [109.999, null], [110, 'ble'],
      // Strap rows exactly on a boundary, and in adjacent buckets that merge into one range.
      [200, 'chest_strap'], [199.999, 'ble'], [209.999, 'ble'], [210, 'chest_strap'], [219, 'ble'], [220, null],
    ])
    await seed([[220, 'chest_strap']], OTHER)
    await seed([[99, 'ble'], [300, 'ble']], OTHER)
    // Read: the three strap rows, 99.999, 110, 199.999 and 220.
    expect(await sameRows(WINDOW)).toBe(7)
  })

  it('window edges: a strap row just outside the window decides nothing', async () => {
    const window: Span = { from: at(102), to: at(600) }
    await seed([
      [101.999, 'chest_strap'], [102, 'ble'], [103, 'ble'],
      [600, 'ble'], [605, 'chest_strap'],
      [300, 'chest_strap'], [300.5, 'ble'],
    ])
    expect(await sameRows(window)).toBe(4)
  })

  it('slices: a strap row outside the slice but inside the window still decides', async () => {
    await seed([[95, 'chest_strap'], [99, 'ble'], [200, 'ble'], [201, 'chest_strap'], [400, 'ble']])
    await sameRows(WINDOW, [
      { from: at(96), to: at(200) },
      { from: at(99), to: at(99) },
      { from: at(200), to: at(2400) },
      { from: at(2000), to: at(2400) },
    ])
  })

  it('scattered rows from every source, two accounts, many windows and slices', async () => {
    await seed(scatter(7, 1500))
    await seed(scatter(11, 1500), OTHER)
    const slices = [[3, 1203.4], [1203.4, 2397], [1500.001, 1509.999]].map(([a, b]) => ({ from: at(a), to: at(b) }))
    for (const [a, b] of [[0, 2400], [3.001, 2397], [1200, 1210]]) {
      await sameRows({ from: at(a), to: at(b) }, slices)
    }
  }, 30_000)

  it('the profile reads the strap rows once, not once per row', async () => {
    await seed([...ring(Array.from({ length: 400 }, (_, i) => i * 5 + 1)), [50, 'chest_strap']])
    let query: SQL | null = null
    const spy = { execute: (q: SQL) => { query = q; return db.execute(q) } } as unknown as typeof db
    await oura.getObservedHrProfile(spy, USER, WINDOW.from, WINDOW.to)

    const res = await db.execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${query!}`)
    const plan = (res as unknown as { rows: { 'QUERY PLAN': unknown }[] }).rows[0]['QUERY PLAN']
    type Node = { Alias?: string; 'Actual Loops'?: number; Plans?: Node[] }
    const loops: number[] = []
    const walk = (n: Node) => {
      if (n.Alias?.startsWith('st')) loops.push(n['Actual Loops']!)
      n.Plans?.forEach(walk)
    }
    walk((plan as { Plan: Node }[])[0].Plan)
    expect(loops).toEqual([1])
  })
})
