// #4542: the admin usage readout, against a real Postgres (skipped without DATABASE_URL). Rows are
// tagged with the `t4542` section prefix; the grand totals are table-wide, so they are asserted as
// the DIFFERENCE between two summaries around the test's own inserts.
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

  it('the grand totalTokens includes what stopped calls reported', async () => {
    const before = await summary()
    await insert('t4542a', 'ok', 300, 100, 60)
    await insert('t4542a', 'stopped', 58, 40, 30)
    const after = await summary()
    expect(after.totalTokens - before.totalTokens).toBe(358)
    expect(after.totalCalls - before.totalCalls).toBe(2)
    expect(after.totalStoppedCalls - before.totalStoppedCalls).toBe(1)
  })

  it('leaves out a row older than the window, from the sections, the totals and the timeline', async () => {
    const before = await summary()
    await insert('t4542b', 'ok', 100, 50, 60)
    await insert('t4542b', 'ok', 900, 50, 30 * 3600) // 30 h old, window is 24 h
    await insert('t4542b', 'stopped', 77, 50, 30 * 3600)
    const after = await summary()
    const b = tagged(after).find(s => s.section === 't4542b')!
    expect([b.calls, b.totalTokens, b.stoppedCalls, b.stoppedTotalTokens]).toEqual([1, 100, 0, 0])
    expect(after.totalTokens - before.totalTokens).toBe(100)
    expect(after.totalCalls - before.totalCalls).toBe(1)
    expect(after.timeline.reduce((a, t) => a + t.calls, 0) - before.timeline.reduce((a, t) => a + t.calls, 0)).toBe(1)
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
