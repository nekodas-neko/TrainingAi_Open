// #4474: migration 202612101635 gives `ai_call_log` a real `outcome` and strips the `-stopped`
// section suffix. This pins the migration (every old row shape; run twice changes nothing; the
// reverse statement restores the old shape exactly) and the admin usage readout (the same history
// gives the same figures before and after, except the stopped count it now shows, and a stop followed
// by a re-ask is still not a double call).
//
// Runs only against a real Postgres (CI's Tests job sets DATABASE_URL). Rows are tagged with the
// `t4474` section prefix so the assertions ignore anything else in the shared table.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { migrationTestLock, runMigrationSql } from './migration-test-lock'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const canRun = !!process.env.DATABASE_URL
const migrationSql = () =>
  readFileSync(join(process.cwd(), 'lib/data/postgres/migrations/202612101635_ai_call_log_outcome.sql'), 'utf8')
// The one statement the migration's header gives for reversing the backfill.
const REVERSE = `UPDATE ai_call_log SET section = section || '-stopped' WHERE outcome = 'stopped' AND section NOT LIKE '%-stopped'`

type Row = { section: string; ok: boolean; input: number | null; total: number | null; latency: number; fp: string | null; ago: number }
// The history as the OLD code wrote it: `outcome` is left at its default, a stop is `<section>-stopped`
// with ok = true.
const HISTORY: Row[] = [
  { section: 't4474a', ok: true,  input: 60,  total: 100,  latency: 800,  fp: 'fa', ago: 600 },
  { section: 't4474a', ok: true,  input: 120, total: 200,  latency: 1200, fp: 'fa', ago: 595 }, // double trip with the row above
  { section: 't4474a', ok: true,  input: null, total: null, latency: 400, fp: null, ago: 500 },   // null tokens
  { section: 't4474a', ok: false, input: null, total: null, latency: 300, fp: 'fb', ago: 400 },
  { section: 't4474b', ok: true,  input: 30,  total: 50,   latency: 500,  fp: 'fc', ago: 300 },
  { section: 't4474b-stopped', ok: true, input: null, total: null, latency: 200, fp: 'fd', ago: 200 },
  { section: 't4474b', ok: true,  input: 30,  total: 50,   latency: 700,  fp: 'fd', ago: 195 }, // a re-ask right after the stop: NOT a double call
  { section: 't4474b-stopped', ok: true, input: 5, total: 8, latency: 100, fp: null, ago: 100 },
  { section: 't4474-stopped-x', ok: true, input: 1, total: 2, latency: 10, fp: null, ago: 90 },   // the word, not the suffix
  { section: 't4474x-stopped-y', ok: false, input: null, total: null, latency: 10, fp: null, ago: 80 },
]

describe.skipIf(!canRun)('migration 202612101635 — ai_call_log outcome (#4474)', () => {
  let pool: import('pg').Pool
  const lock = migrationTestLock(() => pool)

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
  })
  beforeEach(async () => { await lock.acquire(); await clean(); await seed() })
  afterEach(async () => { await clean(); await lock.release() })
  afterAll(async () => { if (canRun) await clean() })

  const clean = () => pool.query(`DELETE FROM ai_call_log WHERE section LIKE 't4474%'`)
  const seed = async () => {
    for (const r of HISTORY) {
      await pool.query(
        `INSERT INTO ai_call_log (section, model, input_tokens, total_tokens, latency_ms, ok, fingerprint, created_at)
         VALUES ($1, 'm', $2, $3, $4, $5, $6, now() - make_interval(secs => $7))`,
        [r.section, r.input, r.total, r.latency, r.ok, r.fp, r.ago])
    }
  }
  const shape = async () => (await pool.query<{ section: string; outcome: string; ok: boolean; input_tokens: number | null; latency_ms: number }>(
    `SELECT section, outcome, ok, input_tokens, latency_ms FROM ai_call_log WHERE section LIKE 't4474%' ORDER BY created_at`)).rows

  it('backfills outcome and strips the suffix: ok, failed, stopped, and the word inside a name', async () => {
    const before = await shape()
    expect(before.every(r => r.outcome === 'ok')).toBe(true) // the default: how old code left them
    await runMigrationSql(pool, migrationSql())
    expect((await shape()).map(r => [r.section, r.outcome, r.ok])).toEqual([
      ['t4474a', 'ok', true], ['t4474a', 'ok', true], ['t4474a', 'ok', true], ['t4474a', 'failed', false],
      ['t4474b', 'ok', true], ['t4474b', 'stopped', true], ['t4474b', 'ok', true], ['t4474b', 'stopped', true],
      ['t4474-stopped-x', 'ok', true], ['t4474x-stopped-y', 'failed', false],
    ])
    // Nothing deleted, no other column touched (null tokens stay null).
    const after = await shape()
    expect(after).toHaveLength(HISTORY.length)
    expect(after.map(r => [r.input_tokens, r.latency_ms])).toEqual(before.map(r => [r.input_tokens, r.latency_ms]))
  })

  it('is idempotent: running it again changes nothing, and does not touch rows the new code wrote', async () => {
    await runMigrationSql(pool, migrationSql())
    // A row the NEW code wrote after the first run: its own section, outcome stopped.
    await pool.query(`INSERT INTO ai_call_log (section, model, ok, outcome, latency_ms) VALUES ('t4474c', 'm', true, 'stopped', 5)`)
    const once = await shape()
    await runMigrationSql(pool, migrationSql())
    expect(await shape()).toEqual(once)
  })

  it('the reverse statement restores the old shape exactly', async () => {
    const original = (await shape()).map(r => [r.section, r.ok])
    await runMigrationSql(pool, migrationSql())
    await pool.query(REVERSE)
    expect((await shape()).map(r => [r.section, r.ok])).toEqual(original)
  })

  it('the CHECK refuses an outcome outside ok, failed, stopped', async () => {
    await expect(pool.query(`INSERT INTO ai_call_log (section, model, ok, outcome) VALUES ('t4474z', 'm', true, 'cancelled')`))
      .rejects.toThrow(/ai_call_log_outcome_check/)
  })

  describe('the admin usage readout', () => {
    // The readout as `main` ran it, over the old shape. Parameters: sinceHours, windowSeconds.
    const oldSections = async () => (await pool.query(`
      SELECT section, count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS errors,
             COALESCE(sum(input_tokens), 0)::int AS input_tokens, COALESCE(sum(total_tokens), 0)::int AS total_tokens,
             COALESCE(round(avg(latency_ms)), 0)::int AS avg_latency_ms
      FROM ai_call_log WHERE created_at > now() - make_interval(hours => 24) AND section LIKE 't4474%'
      GROUP BY section ORDER BY section`)).rows
    const oldDoubleTrips = async (windowSeconds: number) => (await pool.query(`
      WITH gaps AS (
        SELECT section, fingerprint, EXTRACT(EPOCH FROM (created_at - LAG(created_at) OVER (PARTITION BY user_id, section, fingerprint ORDER BY created_at))) AS gap_sec
        FROM ai_call_log WHERE created_at > now() - make_interval(hours => 24) AND fingerprint IS NOT NULL AND section LIKE 't4474%')
      SELECT section, count(*) FILTER (WHERE gap_sec IS NOT NULL AND gap_sec <= $1)::int AS redundant_calls
      FROM gaps GROUP BY section HAVING count(*) FILTER (WHERE gap_sec IS NOT NULL AND gap_sec <= $1) > 0 ORDER BY section`, [windowSeconds])).rows
    const newSummary = async () => {
      const repo = await (await import('@/lib/data')).getRepository()
      const sum = await repo.getAiCallUsageSummary(24, 120, 6)
      return { ...sum, sections: sum.sections.filter(s => s.section.startsWith('t4474')), doubleTrips: sum.doubleTrips.filter(d => d.section.startsWith('t4474')) }
    }

    it('gives the same figures before and after, plus the stopped count', async () => {
      const oldRows = await oldSections()
      const oldTrips = await oldDoubleTrips(120)
      await runMigrationSql(pool, migrationSql())
      const sum = await newSummary()

      for (const o of oldRows.filter(r => !r.section.endsWith('-stopped') || r.section.includes('-stopped-'))) {
        const n = sum.sections.find(s => s.section === o.section)!
        expect([n.calls, n.errors, n.inputTokens, n.totalTokens, n.avgLatencyMs], o.section)
          .toEqual([o.calls, o.errors, o.input_tokens, o.total_tokens, o.avg_latency_ms])
      }
      // A section that was filed as `<x>-stopped` is now the stopped count of `<x>`, and its calls stay out of x's figures.
      expect(sum.sections.find(s => s.section === 't4474b')!.stoppedCalls).toBe(oldRows.find(r => r.section === 't4474b-stopped')!.calls)
      expect(sum.sections.some(s => s.section.endsWith('-stopped') && s.section === 't4474b-stopped')).toBe(false)
      // Summed over this test's own sections: the totals are table-wide and other tests share the table.
      expect(sum.sections.reduce((a, s) => a + s.stoppedCalls, 0)).toBe(2)
      // Every call is still counted once (calls + stopped), as before. The totals are table-wide, so only the tagged sections are summed.
      expect(sum.sections.reduce((a, s) => a + s.calls + s.stoppedCalls, 0)).toBe(oldRows.reduce((a, r) => a + r.calls, 0))
      // Double trips: the same one, and the stop + re-ask (fingerprint fd) is not a pair.
      expect(sum.doubleTrips.map(d => [d.section, d.redundantCalls])).toEqual(oldTrips.map(d => [d.section, d.redundant_calls]))
      expect(sum.doubleTrips).toEqual([expect.objectContaining({ section: 't4474a', redundantCalls: 1 })])
    })

    it('reads rows the previous release wrote after the migration as the migration would have left them', async () => {
      await clean()
      await runMigrationSql(pool, migrationSql())
      // The old code's insert names no `outcome`: a failure is only `ok = false`, a stop only a suffix.
      await pool.query(`INSERT INTO ai_call_log (section, model, ok, total_tokens, latency_ms, fingerprint, created_at) VALUES
        ('t4474e', 'm', true, 100, 500, 'fe', now() - interval '50 seconds'),
        ('t4474e', 'm', false, null, 90, null, now() - interval '40 seconds'),
        ('t4474e-stopped', 'm', true, 7, 60, 'fe', now() - interval '30 seconds'),
        ('t4474e', 'm', true, 100, 700, 'fe', now() - interval '20 seconds')`)
      const sum = await newSummary()
      expect(sum.sections.map(s => s.section)).toEqual(['t4474e'])
      const e = sum.sections[0]
      expect([e.calls, e.errors, e.stoppedCalls, e.totalTokens, e.stoppedTotalTokens]).toEqual([3, 1, 1, 200, 7])
      // The stop between the two asks is not a call of its own, so the two asks are still one repeat.
      expect(sum.doubleTrips.map(d => [d.section, d.redundantCalls])).toEqual([['t4474e', 1]])
    })

    it('keeps what a stopped call reported in the tokens it totals, beside the section\'s own', async () => {
      await clean()
      await runMigrationSql(pool, migrationSql())
      await pool.query(`INSERT INTO ai_call_log (section, model, ok, outcome, total_tokens, created_at) VALUES
        ('t4474f', 'm', true, 'ok', 300, now() - interval '9 seconds'),
        ('t4474f', 'm', true, 'stopped', 58, now() - interval '5 seconds')`)
      const f = (await newSummary()).sections.find(s => s.section === 't4474f')!
      expect([f.totalTokens, f.stoppedTotalTokens]).toEqual([300, 58])
    })

    it('a stop followed at once by a re-ask is not a double call, written by the new code', async () => {
      await clean()
      await pool.query(`INSERT INTO ai_call_log (section, model, ok, outcome, fingerprint, created_at) VALUES
        ('t4474d', 'm', true, 'stopped', 'same', now() - interval '10 seconds'),
        ('t4474d', 'm', true, 'ok',      'same', now() - interval '5 seconds')`)
      expect((await newSummary()).doubleTrips).toEqual([])
      // Two completed calls with the same inputs still are.
      await pool.query(`INSERT INTO ai_call_log (section, model, ok, outcome, fingerprint, created_at) VALUES ('t4474d', 'm', true, 'ok', 'same', now() - interval '2 seconds')`)
      expect((await newSummary()).doubleTrips.map(d => [d.section, d.redundantCalls])).toEqual([['t4474d', 1]])
    })
  })
})
