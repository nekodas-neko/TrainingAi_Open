// #4766 — the days with a rated set and the days with a tapped "how it felt" answer, as counts.
// Real Postgres, made-up accounts. Skips cleanly with no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const id = (n: number) => `00000000-0000-4000-8000-0000000fe2${String(n).padStart(2, '0')}`
const ME = id(1)
const OTHER = id(2)

describe.skipIf(!canRun)('countRatedSetAndFeltDays (#4766)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let n = 10

  async function workout(user: string, startedAt: string, deleted = false) {
    const wid = id(n++)
    await pool.query(
      `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, was_override, phase_type, deleted_at)
       VALUES ($1, $2, 'Test Day', $3, $3::timestamptz + interval '1 hour', false, 'normal', ${deleted ? 'now()' : 'NULL'})`,
      [wid, user, startedAt],
    )
    return wid
  }
  async function lift(ws: string, effort: [number, string] | null, deleted = false) {
    const lid = id(n++)
    await pool.query(
      `INSERT INTO exercise_logs (id, workout_session_id, exercise_name, estimated_1rm, logged_at, effort_vs_plan, effort_source, deleted_at)
       VALUES ($1, $2, 'Test Lift', 100, now(), $3, $4, ${deleted ? 'now()' : 'NULL'})`,
      [lid, ws, effort?.[0] ?? null, effort?.[1] ?? null],
    )
    return lid
  }
  async function set(lid: string, number: number, source: string | null, deleted = false) {
    await pool.query(
      `INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps, rpe, rpe_source, deleted_at)
       VALUES ($1, $2, $3, 50, 5, ${source ? 8 : 'NULL'}, $4, ${deleted ? 'now()' : 'NULL'})`,
      [id(n++), lid, number, source],
    )
  }

  beforeAll(async () => {
    const { Pool } = await import('pg')
    pool = new Pool({ connectionString: process.env.DATABASE_URL })
    await clean()
    for (const [uid, email] of [[ME, 'cc-me@example.test'], [OTHER, 'cc-other@example.test']]) {
      await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [uid, email])
    }
    // 10 Oct: two rated sets and a tapped answer on one day counts once for each.
    const d10 = await workout(ME, '2026-10-10T12:00:00Z')
    const l10 = await lift(d10, [1, 'tapped'])
    await set(l10, 1, 'rated'); await set(l10, 2, 'rated')
    // 11 Oct: only untouched pre-fills and a default answer: neither counts.
    const d11 = await workout(ME, '2026-10-11T01:00:00Z')
    const l11 = await lift(d11, [0, 'default'])
    await set(l11, 1, 'expected'); await set(l11, 2, null)
    // 12 Oct: a deleted set, a deleted lift's answer: neither counts. A live lift with no answer.
    const d12 = await workout(ME, '2026-10-12T01:00:00Z')
    const l12 = await lift(d12, null)
    await set(l12, 1, 'rated', true)
    const l12b = await lift(d12, [-1, 'tapped'], true)
    await set(l12b, 1, 'rated')
    // 13 Oct: a deleted workout.
    const d13 = await workout(ME, '2026-10-13T01:00:00Z', true)
    const l13 = await lift(d13, [1, 'tapped'])
    await set(l13, 1, 'rated')
    // 14 Oct: only an answer, no rated set.
    const d14 = await workout(ME, '2026-10-14T01:00:00Z')
    await lift(d14, [-1, 'tapped'])
    // 20 Oct: outside the range below.
    const d20 = await workout(ME, '2026-10-20T01:00:00Z')
    const l20 = await lift(d20, [1, 'tapped'])
    await set(l20, 1, 'rated')
    // The other account has every kind of day.
    for (const day of ['10', '11', '14']) {
      const w = await workout(OTHER, `2026-10-${day}T01:00:00Z`)
      const l = await lift(w, [1, 'tapped'])
      await set(l, 1, 'rated')
    }
    const { getRepository } = await import('@/lib/data')
    repo = await getRepository()
  })
  afterAll(async () => { await clean(); await pool?.end() })
  async function clean() {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[ME, OTHER]])
  }

  it('counts days, not rows, leaves out untouched pre-fills, default answers and deleted rows, and only the range', async () => {
    expect(await repo.countRatedSetAndFeltDays(ME, '2026-10-01', '2026-10-15', 'UTC'))
      .toEqual({ ratedSetDays: 1, feltDays: 2 })
  })

  it('reads nothing of another account', async () => {
    expect(await repo.countRatedSetAndFeltDays(OTHER, '2026-10-01', '2026-10-15', 'UTC'))
      .toEqual({ ratedSetDays: 3, feltDays: 3 })
    expect(await repo.countRatedSetAndFeltDays(ME, '2026-10-11', '2026-10-13', 'UTC'))
      .toEqual({ ratedSetDays: 0, feltDays: 0 })
  })

  it('puts a workout on the local day of the user\'s own zone', async () => {
    // 10 Oct 12:00 UTC is 11 Oct 01:00 in Auckland: the day moves with the zone.
    expect(await repo.countRatedSetAndFeltDays(ME, '2026-10-11', '2026-10-11', 'Pacific/Auckland'))
      .toEqual({ ratedSetDays: 1, feltDays: 1 })
    expect(await repo.countRatedSetAndFeltDays(ME, '2026-10-10', '2026-10-10', 'Pacific/Auckland'))
      .toEqual({ ratedSetDays: 0, feltDays: 0 })
  })
})
