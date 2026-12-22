// #4338: the Health trends route summed each exercise's volume from a fully hydrated tree of every
// exercise and set row. It now takes one SQL total per workout. The response must not move: this
// pins today's JSON for a fixture of two days and three workouts (one never finished), with volumes
// whose double-precision sum depends on the order they are added in.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004338'
const TZ = 'Australia/Brisbane'
const id = (n: number) => `00000000-0000-4000-8000-0000000043${String(n).padStart(2, '0')}`

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('health/trends — volume summed in SQL leaves the response unchanged (#4338)', () => {
  let pool: import('pg').Pool
  let dayA: string, dayB: string

  // Local midday N days back (02:00 UTC = 12:00 Brisbane), so no fixture straddles a date boundary.
  const middayDaysAgo = (n: number) => {
    const d = new Date(Date.now() - n * 86_400_000)
    d.setUTCHours(2, 0, 0, 0)
    return d
  }
  const cleanup = async () => { await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER]) }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { toAestDay } = await import('@trainingai/shared/date-utils')
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `volume-sql-${USER}@example.com`, TZ])
    await cleanup()
    const a = middayDaysAgo(3), b = middayDaysAgo(2)
    dayA = toAestDay(a, TZ); dayB = toAestDay(b, TZ)
    // [session n, started, finished?, paused s, per-exercise volumes in logged order (null = none)]
    const sessions: [number, Date, Date | null, number | null, (number | null)[]][] = [
      [1, a, new Date(a.getTime() + 50 * 60_000), 120, [1234.1, 0.7, 333.3, null, 2750.55]],
      [2, new Date(a.getTime() + 4 * 3_600_000), new Date(a.getTime() + 4 * 3_600_000 + 30 * 60_000), null, [880.2, 91.1]],
      [3, b, null, null, [412.4]],
    ]
    for (const [n, started, done, paused, vols] of sessions) {
      await pool.query(
        `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, paused_sec, phase_type)
         VALUES ($1, $2, 'Push', $3, $4, $5, 'peak')`, [id(n), USER, started, done, paused])
      for (const [i, v] of vols.entries()) {
        await pool.query(
          `INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, volume) VALUES ($1, $2, $3, $4, $5)`,
          [id(n * 10 + i), id(n), `Lift ${i}`, new Date(started.getTime() + i * 60_000), v])
      }
    }
    // A removed exercise log is not counted, as before.
    await pool.query(
      `INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, volume, deleted_at) VALUES ($1, $2, 'Gone', $3, 999, now())`,
      [id(90), id(1), a])
  })
  afterAll(async () => {
    if (!canRun) return
    await cleanup()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('totals each workout to the bit the hydrated in-memory sum gave', async () => {
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const from = middayDaysAgo(10)
    const hydrated = await repo.getWorkoutSessionsFrom(USER, from)
    const totals = await repo.getSessionVolumesFrom(USER, from)
    expect(totals.map(t => t.id)).toEqual(hydrated.map(h => h.id))
    for (const [i, h] of hydrated.entries()) {
      expect(totals[i].volume).toBe(h.exercises.reduce((sum, ex) => sum + (ex.volume ?? 0), 0))
      expect(totals[i].startedAt).toEqual(h.startedAt)
      expect(totals[i].completedAt).toEqual(h.completedAt ?? null)
      expect(totals[i].pausedSec).toBe(h.pausedSec ?? null)
    }
    expect(totals.map(t => t.volume)).not.toContain(0) // the deleted log's 999 is not in any total
  })

  it('asks for the totals, not for every exercise and set row', async () => {
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const hydrate = vi.spyOn(repo, 'getWorkoutSessionsFrom')
    try {
      const { GET } = await import('../route')
      await GET()
      expect(hydrate).not.toHaveBeenCalled()
    } finally { hydrate.mockRestore() }
  })

  it('returns the same workout fields for the two days', async () => {
    const { GET } = await import('../route')
    const res = await GET()
    expect(res.status).toBe(200)
    const { trends } = await res.json() as { trends: { date: string; sessionDurationMin: number | null; workoutDensity: number | null }[] }
    const pick = trends.filter(t => t.date === dayA || t.date === dayB)
      .map(t => ({ date: t.date === dayA ? 'A' : 'B', sessionDurationMin: t.sessionDurationMin, workoutDensity: t.workoutDensity }))
    // Pinned from `main` before the change: 78 min active for day A, its two finished workouts; day B's
    // only workout never finished, so it counts for nothing.
    expect(pick).toEqual([
      { date: 'A', sessionDurationMin: 78, workoutDensity: 67.8 },
      { date: 'B', sessionDurationMin: null, workoutDensity: null },
    ])
    expect(trends.filter(t => t.date !== dayA && t.date !== dayB).every(t => t.sessionDurationMin == null && t.workoutDensity == null)).toBe(true)
  })
})
