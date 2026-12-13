// #4699 — the one-RM rewrite's failure answers. Real Postgres (a scratch database), one made-up account,
// no model call. Each test fails on the code before the fix.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { StylelessLogChange } from '@trainingai/shared/workout/styleless-one-rm-rederive'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046990a1'
const id = (n: number) => `00000000-0000-4000-9000-${String(4699_000 + n).padStart(12, '0')}`
const WS = id(1), EL = id(2), SL1 = id(3), SL2 = id(4)

const change = (sets: string[]): StylelessLogChange => ({
  exerciseLogId: EL, exerciseName: 'Scratch Curl', loggedAt: new Date('2026-12-01T01:00:00Z'),
  before: { estimated1rm: 100, target80: 80 }, after: { estimated1rm: 110, target80: 88 },
  sets: sets.map(s => ({ setLogId: s, weightKg: 50, reps: 8, intensityPct: 77 })),
} as unknown as StylelessLogChange)

describe.skipIf(!canRun)('one-RM rewrite failure answers (#4699)', () => {
  let pool: import('pg').Pool
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [A])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'one-rm-4699@example.com','x','Australia/Brisbane')`, [A])
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [A]) })
  const seed = async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
    await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Scratch Day','2026-12-01T00:00:00Z')`, [WS, A])
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups, estimated_1rm, target_80) VALUES ($1,$2,'Scratch Curl','2026-12-01T01:00:00Z',ARRAY['biceps'],100,80)`, [EL, WS])
    for (const [sl, n] of [[SL1, 1], [SL2, 2]] as const) {
      await pool.query(`INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps, intensity_pct) VALUES ($1,$2,$3,50,8,70)`, [sl, EL, n])
    }
  }
  beforeEach(seed)

  it('says "or gone" when the log was hard-deleted mid-run', async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    await pool.query(`DELETE FROM exercise_logs WHERE id = $1`, [EL])
    const r = await applyOneRmRewrite(A, [change([SL1])])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain("not this user's, or gone")
  })

  it('skips a tombstoned set and still writes every live set', async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    await pool.query(`UPDATE set_logs SET deleted_at = now() WHERE id = $1`, [SL2])
    const r = await applyOneRmRewrite(A, [change([SL1, SL2])])
    expect(r).toEqual({ ok: true, written: 1 })
    const { rows } = await pool.query(`SELECT id, intensity_pct FROM set_logs WHERE exercise_log_id = $1 ORDER BY set_number`, [EL])
    expect(Number(rows[0].intensity_pct)).toBe(77)
    expect(Number(rows[1].intensity_pct)).toBe(70)
  })

  it('answers a real deadlock as a failed run instead of throwing', async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    const { Pool } = await import('pg')
    // Postgres aborts whichever side runs the deadlock check first. The rewrite starts waiting
    // first, so it is nearly always the one aborted; when the other side loses instead, that
    // attempt proves nothing about the catch, so reseed and try again. The test fails unless the
    // rewrite was aborted at least once, so it cannot pass without exercising the catch.
    let rewriteWasAborted = false
    for (let attempt = 0; attempt < 5 && !rewriteWasAborted; attempt++) {
      if (attempt > 0) await seed()
      const other = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
      const c2 = await other.connect()
      try {
        // The rewrite locks the log, then its set. The second connection locks the set first,
        // then the log, so each waits on the other.
        await c2.query('BEGIN')
        await c2.query(`SELECT 1 FROM set_logs WHERE id = $1 FOR UPDATE`, [SL1])
        const run = applyOneRmRewrite(A, [change([SL1])])
        await new Promise(r => setTimeout(r, 300))
        const second = c2.query(`SELECT 1 FROM exercise_logs WHERE id = $1 FOR UPDATE`, [EL]).then(
          () => 'ok',
          // End this side at once when it is the one aborted, so the rewrite is never left waiting.
          async (e: { code?: string }) => { await c2.query('ROLLBACK').catch(() => {}); return e.code },
        )
        const [first, secondRes] = await Promise.race([
          Promise.all([run.then(v => v, e => ({ threw: e })), second]),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('deadlock wait timed out')), 15000)),
        ]) as [unknown, string | undefined]
        if (secondRes === '40P01') continue // the other side lost and has already rolled back
        expect(first).toMatchObject({ ok: false })
        expect((first as { error: string }).error).toContain('changed during the run')
        rewriteWasAborted = true
      } finally {
        await c2.query('ROLLBACK').catch(() => {})
        c2.release(); await other.end()
      }
    }
    expect(rewriteWasAborted).toBe(true)
  }, 90_000)
})
