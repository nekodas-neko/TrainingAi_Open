// #5008 — strap heart rate that arrives late. The route dropped every sample over seven days old and
// still answered ok, so the phone deleted its only copy. It now takes what the server keeps (less a
// day, so the next clean-up does not undo it) and says how many it refused.
//
// Real route against a real Postgres (DATABASE_URL); skips without one. The clean-ups delete for every
// user, so each runs inside a transaction that is rolled back.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { HR_RETENTION_DAYS, RR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000005008'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000005008', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => true) }))

const DAY = 86_400_000
const MIN = 60_000

describe.skipIf(!canRun)('POST /api/hr-ingest with late samples (#5008)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let oura: typeof import('@/lib/data/postgres/slices/oura')
  let POST: typeof import('@/app/api/hr-ingest/route').POST

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool(); db = client.getDb()
    oura = await import('@/lib/data/postgres/slices/oura')
    ;({ POST } = await import('@/app/api/hr-ingest/route'))
    await pool.query(
      `INSERT INTO users (id, email, name, timezone) VALUES ($1, 'hr-ingest-5008@local.dev', 'Late', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER])
  })
  afterAll(async () => { await pool.query('DELETE FROM users WHERE id = $1', [USER]) })
  beforeEach(async () => {
    for (const t of ['oura_heartrate', 'rr_intervals']) await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
  })

  const post = async (samples: unknown[]) => {
    const res = await POST(new Request('http://x/api/hr-ingest', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ samples }),
    }))
    expect(res.status).toBe(200)
    return res.json()
  }
  const ages = async (table: 'oura_heartrate' | 'rr_intervals', column: 'timestamp' | 'at', x: Pick<typeof db, 'execute'> = db) => {
    const { sql } = await import('drizzle-orm')
    const res = await x.execute(sql`SELECT ${sql.raw(column)} AS t FROM ${sql.raw(table)} WHERE user_id = ${USER} ORDER BY 1 DESC`)
    return res.rows.map(r => Math.round((Date.now() - new Date(r.t as string).getTime()) / DAY))
  }
  /** Both clean-ups, then `check`, then rolled back. */
  const afterCleanUp = async (check: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>) => {
    const rollback = new Error('rollback')
    await expect(db.transaction(async tx => {
      await oura.pruneHeartrate(tx)
      await oura.pruneRrIntervals(tx)
      await check(tx)
      throw rollback
    })).rejects.toBe(rollback)
  }
  const aged = (days: number) => ({ at: Date.now() - days * DAY, bpm: 120, rr: [500] })

  it('keeps samples 6, 8 and 100 days old, refuses one 200 days old and says so', async () => {
    expect(await post([aged(6), aged(8), aged(100), aged(200)]))
      .toEqual({ ok: true, stored: 3, rrStored: 2, refusedOld: 1, refusedFuture: 0 })
    expect(await ages('oura_heartrate', 'timestamp')).toEqual([6, 8, 100])
    // Beat intervals are kept half as long, so the 100-day-old beat is not stored.
    expect(await ages('rr_intervals', 'at')).toEqual([6, 8])
  })

  it('what it accepts at the edge of each table survives the clean-up run straight after', async () => {
    const hrEdge = { at: Date.now() - (HR_RETENTION_DAYS - 1) * DAY + 5 * MIN, bpm: 121 }
    const rrEdge = { at: Date.now() - (RR_RETENTION_DAYS - 1) * DAY + 5 * MIN, bpm: 120, rr: [500] }
    const body = await post([hrEdge, rrEdge])
    expect(body).toMatchObject({ stored: 2, rrStored: 1, refusedOld: 0 })
    await afterCleanUp(async tx => {
      expect(await ages('oura_heartrate', 'timestamp', tx)).toEqual([RR_RETENTION_DAYS - 1, HR_RETENTION_DAYS - 1])
      expect(await ages('rr_intervals', 'at', tx)).toEqual([RR_RETENTION_DAYS - 1])
    })
  })

  it('takes a request with no beat intervals, and still refuses the future and bad heart rate', async () => {
    const at = Date.now() - 8 * DAY
    expect(await post([{ at, bpm: 118 }, { at: at + 1000, bpm: 0 }, { at: Date.now() + 10 * MIN, bpm: 119 }]))
      .toEqual({ ok: true, stored: 1, rrStored: 0, refusedOld: 0, refusedFuture: 1 })
  })
})
