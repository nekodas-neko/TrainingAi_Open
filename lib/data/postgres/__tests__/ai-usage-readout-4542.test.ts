// #4542: the admin usage readout, against a real Postgres (skipped without DATABASE_URL). Rows are
// tagged with the `t4542` section prefix. Other test files write `ai_call_log` in the same database
// at the same time, so nothing here asserts a table-wide figure: sums are taken over this test's own
// tagged sections, and a grand total is only asserted as "at least" that. How the grand totals are
// summed is tested on made-up sections in `ai-usage-totals-4542.test.ts`.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('admin AI usage readout (#4542)', () => {
  let pool: import('pg').Pool
  const clean = () => pool.query(`DELETE FROM ai_call_log WHERE section LIKE 't4542%'`)
  const summary = async () => (await (await import('@/lib/data')).getRepository()).getAiCallUsageSummary(24, 120, 6)
  const tagged = (sum: Awaited<ReturnType<typeof summary>>) => sum.sections.filter(s => s.section.startsWith('t4542'))

  beforeAll(async () => { pool = (await import('@/lib/data/postgres/client')).getPool() })
  beforeEach(async () => { await clean() })
  afterAll(async () => { if (canRun) await clean() })

  const insert = (section: string, outcome: 'ok' | 'failed' | 'stopped', tokens: number | null, latency: number, agoSeconds: number) =>
    pool.query(
      `INSERT INTO ai_call_log (section, model, ok, outcome, input_tokens, output_tokens, total_tokens, latency_ms, created_at)
       VALUES ($1, 'm', $2, $3, $4, $5, $6, $7, now() - make_interval(secs => $8))`,
      [section, outcome !== 'failed', outcome, tokens && Math.floor(tokens * 0.7), tokens && Math.ceil(tokens * 0.3), tokens, latency, agoSeconds])

  const sumOf = (sections: ReturnType<typeof tagged>, f: (s: ReturnType<typeof tagged>[number]) => number) => sections.reduce((a, s) => a + f(s), 0)

  it('the tagged sections add up to what was inserted, stopped tokens included, and the grand total holds them', async () => {
    await insert('t4542a', 'ok', 300, 100, 60)
    await insert('t4542a', 'stopped', 58, 40, 30)
    const sum = await summary()
    const mine = tagged(sum)
    expect(sumOf(mine, s => s.totalTokens + s.stoppedTotalTokens)).toBe(358)
    expect(sumOf(mine, s => s.calls + s.stoppedCalls)).toBe(2)
    expect(sumOf(mine, s => s.stoppedCalls)).toBe(1)
    expect(sum.totalTokens).toBeGreaterThanOrEqual(358)
    expect(sum.totalCalls).toBeGreaterThanOrEqual(2)
    expect(sum.totalStoppedCalls).toBeGreaterThanOrEqual(1)
    // The grand totals are the sum of every section in the same answer, stopped ones included: true
    // whatever else is in the table, and false if the adapter drops or double-counts stopped tokens.
    expect(sum.totalTokens).toBe(sumOf(sum.sections, s => s.totalTokens + s.stoppedTotalTokens))
    expect(sum.totalCalls).toBe(sumOf(sum.sections, s => s.calls + s.stoppedCalls))
  })

  it('leaves out a row older than the window, from the sections and the timeline', async () => {
    await insert('t4542b', 'ok', 100, 50, 60)
    await insert('t4542b', 'ok', 900, 50, 30 * 3600) // 30 h old, window is 24 h
    await insert('t4542b', 'stopped', 77, 50, 30 * 3600)
    const sum = await summary()
    const b = tagged(sum).find(s => s.section === 't4542b')!
    expect([b.calls, b.totalTokens, b.stoppedCalls, b.stoppedTotalTokens]).toEqual([1, 100, 0, 0])
    // The timeline is table-wide: it holds at least this test's one in-window call.
    expect(sum.timeline.reduce((a, t) => a + t.calls, 0)).toBeGreaterThanOrEqual(1)
  })

  it('keeps a section whose calls were all stopped: its stopped count, and zeros that are numbers', async () => {
    await insert('t4542c', 'stopped', 5, 10, 60)
    await insert('t4542c', 'stopped', null, 20, 30)
    const c = tagged(await summary()).find(s => s.section === 't4542c')!
    expect(c).toEqual({
      section: 't4542c', calls: 0, errors: 0, stoppedCalls: 2, stoppedTotalTokens: 5,
      inputTokens: 0, outputTokens: 0, totalTokens: 0, avgLatencyMs: 0,
    })
    for (const v of Object.values(c)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true)
  })
})
