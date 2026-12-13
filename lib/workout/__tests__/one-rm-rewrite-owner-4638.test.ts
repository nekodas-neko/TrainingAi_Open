// #4638 — the owner is in the one-RM rewrite's writes. Real Postgres, two made-up accounts, no model call.
// A planned id that belongs to another account must not be written, the whole run rolls back, and the
// result says so. The owner's own rows are written exactly as before.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { StylelessLogChange } from '@trainingai/shared/workout/styleless-one-rm-rederive'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046380a1'
const B = '00000000-0000-4000-8000-0000046380b2'
const id = (n: number) => `00000000-0000-4000-9000-${String(4638_000 + n).padStart(12, '0')}`
const WS_A = id(1), EL_A = id(2), SL_A = id(3), WS_B = id(4), EL_B = id(5), SL_B = id(6)

const change = (el: string, sl: string, before = 100, after = 110): StylelessLogChange => ({
  exerciseLogId: el, exerciseName: 'Owner Curl', loggedAt: new Date('2026-12-01T01:00:00Z'),
  before: { estimated1rm: before, target80: 80 }, after: { estimated1rm: after, target80: 88 },
  sets: [{ setLogId: sl, weightKg: 50, reps: 8, intensityPct: 77 }],
} as unknown as StylelessLogChange)

describe.skipIf(!canRun)('the owner is in the one-RM rewrite writes (#4638)', () => {
  let pool: import('pg').Pool
  const snapshot = async () => JSON.stringify((await pool.query(
    `SELECT el.id, el.estimated_1rm, el.target_80, (SELECT json_agg(sl.intensity_pct ORDER BY sl.id) FROM set_logs sl WHERE sl.exercise_log_id = el.id) AS pcts
     FROM exercise_logs el WHERE el.id = ANY($1::uuid[]) ORDER BY el.id`, [[EL_A, EL_B]])).rows)

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    for (const [u, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `one-rm-owner-4638-${n}@example.com`])
    }
  })
  afterAll(async () => {
    if (!pool) return
    for (const u of [A, B]) await pool.query(`DELETE FROM users WHERE id = $1`, [u])
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE id = ANY($1::uuid[])`, [[WS_A, WS_B]])
    for (const [ws, el, sl, u] of [[WS_A, EL_A, SL_A, A], [WS_B, EL_B, SL_B, B]]) {
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [ws, u])
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups, estimated_1rm, target_80) VALUES ($1,$2,'Owner Curl','2026-12-01T01:00:00Z',ARRAY['biceps'],100,80)`, [el, ws])
      await pool.query(`INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps, intensity_pct) VALUES ($1,$2,1,50,8,70)`, [sl, el])
    }
  })

  it("writes the owner's own rows", async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    const r = await applyOneRmRewrite(A, [change(EL_A, SL_A)])
    expect(r).toEqual({ ok: true, written: 1 })
    const { rows } = await pool.query(`SELECT estimated_1rm, target_80 FROM exercise_logs WHERE id = $1`, [EL_A])
    expect(Number(rows[0].estimated_1rm)).toBe(110)
    expect(Number(rows[0].target_80)).toBe(88)
    const sl = await pool.query(`SELECT intensity_pct FROM set_logs WHERE id = $1`, [SL_A])
    expect(Number(sl.rows[0].intensity_pct)).toBe(77)
  })

  it("does not write another account's planned log, reports it, and rolls the whole run back", async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    const before = await snapshot()
    const r = await applyOneRmRewrite(A, [change(EL_A, SL_A), change(EL_B, SL_B)])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain("not this user's")
    expect(await snapshot()).toBe(before)
  })

  it("does not write another account's set under the owner's own log", async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    const before = await snapshot()
    const r = await applyOneRmRewrite(A, [change(EL_A, SL_B)])
    expect(r.ok).toBe(false)
    expect(await snapshot()).toBe(before)
  })

  it('still reports a log that changed since the read as a change, not as a foreign row', async () => {
    const { applyOneRmRewrite } = await import('@/lib/workout/rederive-styleless-one-rm')
    const r = await applyOneRmRewrite(A, [change(EL_A, SL_A, 999, 1000)])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('changed during the run')
  })
})
