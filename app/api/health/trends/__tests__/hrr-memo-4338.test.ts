// #4338: a finished workout's heart-rate recovery is remembered, so the Health tab does not re-read
// each workout's heart-rate window and set times on every open. A write that can change either
// drops the memory, and the next request reads again and shows the new figure.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { setUserReadMemosEnabled } from '@/lib/data/postgres/user-read-memo'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000014338'
const TZ = 'Australia/Brisbane'
const id = (n: number) => `00000000-0000-4000-8000-0000000143${String(n).padStart(2, '0')}`

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('health/trends — heart-rate recovery is remembered per finished workout (#4338)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let end: Date
  let day: string
  const N = 3

  const middayDaysAgo = (n: number) => { const d = new Date(Date.now() - n * 86_400_000); d.setUTCHours(2, 0, 0, 0); return d }
  const cleanup = async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM oura_heartrate WHERE user_id = $1`, [USER])
  }
  const strap = (from: Date, bpmAfter: number) => Array.from({ length: 61 }, (_, k) => ({
    timestamp: new Date(from.getTime() + k * 1000), bpm: k === 0 ? 150 : bpmAfter, source: 'chest_strap',
  }))
  async function request() {
    const { GET } = await import('../route')
    const { trends } = await (await GET()).json() as { trends: { date: string; hrr1Bpm: number | null }[] }
    return trends
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `hrr-memo-${USER}@example.com`, TZ])
  })
  afterAll(async () => {
    setUserReadMemosEnabled(null)
    if (!canRun) return
    await cleanup()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  beforeEach(async () => {
    setUserReadMemosEnabled(true)
    await cleanup()
    const { toAestDay } = await import('@trainingai/shared/date-utils')
    // N finished workouts on N days, each with one set ending at its `end`, and a strap series after it.
    for (let n = 1; n <= N; n++) {
      const e = middayDaysAgo(n)
      if (n === 1) { end = e; day = toAestDay(e, TZ) }
      await pool.query(
        `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, phase_type)
         VALUES ($1, $2, 'Push', $3, $4, 'peak')`, [id(n), USER, new Date(e.getTime() - 600_000), new Date(e.getTime() + 300_000)])
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at) VALUES ($1, $2, 'Bench', $3)`, [id(n + 10), id(n), e])
      await pool.query(
        `INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps, set_start_ms, set_end_ms) VALUES ($1, $2, 1, 100, 5, $3, $4)`,
        [id(n + 20), id(n + 10), e.getTime() - 40_000, e.getTime()])
      await repo.upsertOuraHeartrate(USER, strap(e, 130))   // a recovery of 20 bpm
    }
    setUserReadMemosEnabled(true)   // the writes above may have dropped; start clean
  })

  function spies() {
    return { hr: vi.spyOn(repo, 'getHrForWindow'), sets: vi.spyOn(repo, 'getSetTimestampsForSession') }
  }

  it('reads one window and one set list per workout the first time, and none the second', async () => {
    const { hr, sets } = spies()
    try {
      const first = await request()
      expect(hr).toHaveBeenCalledTimes(N)
      expect(sets).toHaveBeenCalledTimes(N)
      hr.mockClear(); sets.mockClear()
      const second = await request()
      expect(hr).not.toHaveBeenCalled()
      expect(sets).not.toHaveBeenCalled()
      expect(second).toEqual(first)                       // the same JSON, not merely the same shape
      expect(first.find(t => t.date === day)?.hrr1Bpm).toBe(20)
    } finally { hr.mockRestore(); sets.mockRestore() }
  })

  it('reads again after a heart-rate write, and shows the new figure', async () => {
    await request()
    await repo.upsertOuraHeartrate(USER, strap(end, 120))  // a recovery of 30 bpm, same instants
    const { hr } = spies()
    try {
      const after = await request()
      expect(hr).toHaveBeenCalled()
      expect(after.find(t => t.date === day)?.hrr1Bpm).toBe(30)
    } finally { hr.mockRestore() }
  })

  it('reads again after a set is logged, a workout is deleted, and the heart rate is marked synced', async () => {
    const writes: [string, () => Promise<unknown>][] = [
      ['logExerciseAndSets', () => repo.logExerciseAndSets(USER,
        { workoutSessionId: id(1), exerciseName: 'Row', muscleGroups: [], loggedAt: end, exerciseLogId: id(60) } as never,
        [{ setNumber: 1, weightKg: 60, reps: 8, useFor1rm: false, setStartMs: end.getTime() - 30_000, setEndMs: end.getTime() + 5_000 } as never])],
      ['markHrSynced', () => repo.markHrSynced(USER, id(2))],
      ['a workout or exercise log deleted (dropZoneMinutesForWorkoutSessions)', () => repo.dropZoneMinutesForWorkoutSessions(USER, [id(3)])],
    ]
    for (const [name, write] of writes) {
      await request()                                   // fill
      await write()
      const { hr } = spies()
      try {
        await request()
        expect(hr, name).toHaveBeenCalled()
      } finally { hr.mockRestore() }
    }
  })

  // Review round 2: a delete that leaves other exercises behind tombstones no session, so it never
  // reached the session-level drop, and the remembered figure outlived the set it was built from.
  it('reads again after one of two exercises is deleted from a finished workout', async () => {
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at) VALUES ($1, $2, 'Row', $3)`, [id(61), id(1), end])
    await pool.query(
      `INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps, set_start_ms, set_end_ms) VALUES ($1, $2, 1, 60, 8, $3, $4)`,
      [id(62), id(61), end.getTime() - 30_000, end.getTime() + 5_000])
    await request()                                     // fill, with both exercises' sets
    const { deleteExerciseLogWithRepo } = await import('@/lib/workout/exercise-log-edits-core')
    expect(await deleteExerciseLogWithRepo(repo, USER, id(61))).toEqual({ found: true, sessionDeleted: false })
    const { hr, sets } = spies()
    try {
      await request()
      expect(hr).toHaveBeenCalled()
      expect(sets).toHaveBeenCalled()
    } finally { hr.mockRestore(); sets.mockRestore() }
  })

  it('does not remember for another user', async () => {
    await request()
    const { hr } = spies()
    try {
      const { auth } = await import('@/auth')
      vi.mocked(auth).mockResolvedValueOnce({ user: { id: '00000000-0000-4000-8000-000000024338', timezone: TZ } } as never)
      await request()
      expect(hr).not.toHaveBeenCalled()   // no workouts for that user, so nothing to read; and none of ours reused
    } finally { hr.mockRestore() }
  })
})
