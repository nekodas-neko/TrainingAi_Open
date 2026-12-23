// BF-222 — a failed sensor retention prune leaves a row in error_events, not only a stdout line.
import { describe, it, expect, afterAll } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const canRun = !!process.env.DATABASE_URL

describe('BF-222 prune failures are recorded', () => {
  it('both sensor prunes route their failure through recordPruneFailure', () => {
    const src = readFileSync(join(process.cwd(), 'lib/data/postgres/slices/oura.ts'), 'utf8')
    // The heart-rate DELETE runs inside pruneHeartrate's transaction with the #3150 verdict freeze.
    const pruneBody = src.match(/export async function pruneHeartrate\([^)]*\)[^{]*\{([^]*?)\n\}\n/)?.[1] ?? ''
    expect(pruneBody).toMatch(/DELETE FROM oura_heartrate/)
    expect(src).toMatch(/pruneHeartrate\(db\)\.catch\(err => recordPruneFailure\(db, 'oura_heartrate', err\)\)/)
    const rrBody = src.match(/export async function pruneRrIntervals\([^)]*\)[^{]*\{([^]*?)\n\}\n/)?.[1] ?? ''
    expect(rrBody).toMatch(/DELETE FROM rr_intervals/)
    expect(src).toMatch(/pruneRrIntervals\(db\)\.catch\(err => recordPruneFailure\(db, 'rr_intervals', err\)\)/)
    expect(src).not.toMatch(/console\.error\('\[prune\] (oura_heartrate|rr_intervals) failed:'/)
  })

  describe.skipIf(!canRun)('against a real database', () => {
    let pool: import('pg').Pool
    afterAll(async () => { if (canRun && pool) await pool.query(`DELETE FROM error_events WHERE url = 'prune:bf222_test'`) })

    it('writes an error_events row naming the table', async () => {
      const { getDb, getPool } = await import('@/lib/data/postgres/client')
      const { recordPruneFailure } = await import('@/lib/data/postgres/slices/oura')
      pool = getPool()
      recordPruneFailure(getDb(), 'bf222_test', new Error('simulated delete failure'))
      const { flushPendingWrites } = await import('@/lib/observability/pending-writes')
      await flushPendingWrites()
      const rows: { message: string; source: string }[] =
        (await pool.query(`SELECT message, source FROM error_events WHERE url = 'prune:bf222_test'`)).rows
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ source: 'server' })
      expect(rows[0].message).toContain('bf222_test retention DELETE failed: simulated delete failure')
    })
  })
})
