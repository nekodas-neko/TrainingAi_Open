// Integration suite for #4315 (one volume price on the log and edit paths; the leaderboard and the
// year review sum the stored volume) and #4316 (a personal record cannot outlive a deleted workout
// after a retry or a replay). Real local Postgres; skips without DATABASE_URL. Zero model calls.
// The code under test opens its own connections, so rows are committed under a fresh user id and
// removed in `afterAll`. Made-up names and numbers only. Sessions are anchored to local midday.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } }) }))

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const TZ = 'Australia/Brisbane'
const DAY = '2026/11/10'
// 12:00 local (AEST, UTC+10) on DAY.
const MIDDAY_MS = Date.UTC(2026, 10, 10, 2, 0, 0)
const MOVER = `Made Up Row ${USER.slice(0, 8)}`

describe.skipIf(!canRun)('workout volume and PR reconcile (#4315, #4316)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let logExerciseFromPayload: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload
  let editExerciseLog: typeof import('../exercise-log-edits').editExerciseLog
  let deleteExerciseLogWithRepo: typeof import('../exercise-log-edits-core').deleteExerciseLogWithRepo
  let deleteWorkoutSessionAndReconcileWithRepo: typeof import('../delete-session-reconcile-core').deleteWorkoutSessionAndReconcileWithRepo

  const payload = (exercise: string, weights: number[], reps: number[], extra: Record<string, unknown> = {}) => ({
    sessionName: 'Made Up Day', exercise, weights, reps, sets: weights.length, localDate: DAY,
    setEndTimes: weights.map((_, i) => MIDDAY_MS + i * 60_000), ...extra,
  })
  const volumeOf = async (id: string) => Number((await pool.query(`SELECT volume FROM exercise_logs WHERE id = $1`, [id])).rows[0].volume)
  const finish = (exerciseLogId: string) => pool.query(
    `UPDATE workout_sessions SET completed_at = started_at + interval '1 hour'
     WHERE id = (SELECT workout_session_id FROM exercise_logs WHERE id = $1)`, [exerciseLogId])
  const prRows = async (name: string) => (await pool.query(`SELECT estimated_1rm FROM personal_records WHERE user_id = $1 AND exercise_name = $2`, [USER, name])).rows

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ logExerciseFromPayload } = await import('@trainingai/shared/workout/log-exercise'))
    ;({ editExerciseLog } = await import('../exercise-log-edits'))
    ;({ deleteExerciseLogWithRepo } = await import('../exercise-log-edits-core'))
    ;({ deleteWorkoutSessionAndReconcileWithRepo } = await import('../delete-session-reconcile-core'))
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    pool = getPool()
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [USER, `vol-${USER}@example.com`, TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1,'2026-11-09',80), ($1,'2026-11-20',200)`, [USER])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM personal_records WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  describe('#4315 one volume price', () => {
    it('an edit of a bodyweight log keeps the body-mass price (the 80 kg weigh-in, not the later 200 kg one)', async () => {
      const logged = await logExerciseFromPayload(USER, payload('Pull-Up', [0, 0], [5, 5]), TZ)
      expect(await volumeOf(logged.exerciseLogId)).toBe(800)
      await editExerciseLog(USER, { exerciseLogId: logged.exerciseLogId, weights: [0, 0], reps: [6, 5] })
      expect(await volumeOf(logged.exerciseLogId)).toBe(880) // main stores 0 here
    })

    it('an assisted edit is never negative', async () => {
      const logged = await logExerciseFromPayload(USER, payload('Pull-Up', [-20], [5]), TZ)
      expect(await volumeOf(logged.exerciseLogId)).toBe(300)
      await editExerciseLog(USER, { exerciseLogId: logged.exerciseLogId, weights: [-20], reps: [6] })
      expect(await volumeOf(logged.exerciseLogId)).toBe(360)
      await editExerciseLog(USER, { exerciseLogId: logged.exerciseLogId, weights: [-100], reps: [6] })
      expect(await volumeOf(logged.exerciseLogId)).toBe(0) // main stores -600
    })

    it('a weighted edit still prices raw weight x reps', async () => {
      const logged = await logExerciseFromPayload(USER, payload(MOVER, [50, 50], [8, 8]), TZ)
      await editExerciseLog(USER, { exerciseLogId: logged.exerciseLogId, weights: [50, 60], reps: [8, 8] })
      expect(await volumeOf(logged.exerciseLogId)).toBe(880)
    })

    it('the year review and the leaderboard sum the stored volumes, and the leaderboard counts finished sessions only', async () => {
      const done = await logExerciseFromPayload(USER, payload('Push-Up', [0, 0], [10, 10], { sessionName: 'Made Up Finished' }), TZ)
      await finish(done.exerciseLogId)
      const open = await logExerciseFromPayload(USER, payload('Push-Up', [0], [10], { sessionName: 'Made Up Open' }), TZ)
      expect(open.exerciseLogId).not.toBe(done.exerciseLogId)

      const { rows } = await pool.query<{ v: number }>(
        `SELECT COALESCE(SUM(el.volume),0)::float AS v FROM exercise_logs el
         JOIN workout_sessions ws ON ws.id = el.workout_session_id
         WHERE ws.user_id = $1 AND ws.deleted_at IS NULL AND ws.completed_at IS NOT NULL AND el.deleted_at IS NULL`, [USER])
      const stored = rows[0].v
      expect(stored).toBeGreaterThan(0)

      const totals = await repo.getYearReviewTotals(USER, new Date('2026-01-01T00:00:00Z'))
      expect(totals.totalVolumeKg).toBeCloseTo(stored, 5) // main sums weight x reps: 0 for these bodyweight sets

      const { GET } = await import('@/app/api/friends/leaderboard/route')
      const body = await (await GET(new Request('http://localhost/api/friends/leaderboard'))).json() as { entries: { isSelf: boolean; allTimeVolumeKg: number; allTimeSessions: number }[] }
      const me = body.entries.find(e => e.isSelf)!
      expect(me.allTimeVolumeKg).toBeCloseTo(stored, 5)
      const { rows: fin } = await pool.query(`SELECT COUNT(*)::int AS n FROM workout_sessions WHERE user_id = $1 AND deleted_at IS NULL AND completed_at IS NOT NULL`, [USER])
      expect(me.allTimeSessions).toBe(fin[0].n)
      const { rows: all } = await pool.query(`SELECT COUNT(*)::int AS n FROM workout_sessions WHERE user_id = $1 AND deleted_at IS NULL`, [USER])
      expect(all[0].n).toBeGreaterThan(fin[0].n)
    })
  })

  describe('#4316 personal records after a retry or replay', () => {
    it('a replay of a log whose exercise log was deleted mints no record', async () => {
      const name = `${MOVER} replay`
      const id = randomUUID()
      const first = await logExerciseFromPayload(USER, payload(name, [100], [5], { exerciseLogId: id }), TZ)
      expect(first.isPR).toBe(true)
      await deleteExerciseLogWithRepo(repo, USER, id)
      expect(await prRows(name)).toHaveLength(0)
      const replay = await logExerciseFromPayload(USER, payload(name, [100], [5], { exerciseLogId: id, workoutSessionId: first.workoutSessionId }), TZ)
      expect(replay.isPR).toBe(false)
      expect(await prRows(name)).toHaveLength(0) // main mints it back
    })

    it('the record write itself refuses a log that is deleted or another user\'s', async () => {
      const name = `${MOVER} direct`
      const id = randomUUID()
      await logExerciseFromPayload(USER, payload(name, [80], [5], { exerciseLogId: id }), TZ)
      await deleteExerciseLogWithRepo(repo, USER, id)
      // A delete landing between the log's commit and the record step: the write sees a gone log.
      expect(await repo.upsertPersonalRecordIfBetter(USER, name, 999, new Date(), id)).toBe(false)
      expect(await prRows(name)).toHaveLength(0)
      expect(await repo.upsertPersonalRecordIfBetter(randomUUID(), name, 999, new Date(), id)).toBe(false)
    })

    it('a retried session delete reconciles even though the session is already tombstoned', async () => {
      const name = `${MOVER} session`
      const logged = await logExerciseFromPayload(USER, payload(name, [100], [5]), TZ)
      expect(await prRows(name)).toHaveLength(1)
      let calls = 0
      const flaky = new Proxy(repo, { get: (t, p, r) => p === 'reconcilePersonalRecord'
        ? async (...a: [string, string]) => { if (calls++ === 0) throw new Error('boom'); return t.reconcilePersonalRecord(...a) }
        : Reflect.get(t, p, r) }) as typeof repo
      await expect(deleteWorkoutSessionAndReconcileWithRepo(flaky, USER, logged.workoutSessionId)).rejects.toThrow('boom')
      expect(await prRows(name)).toHaveLength(1)
      await deleteWorkoutSessionAndReconcileWithRepo(flaky, USER, logged.workoutSessionId)
      expect(await prRows(name)).toHaveLength(0) // main returns early on the retry
    })

    it('a retried exercise-log delete reconciles even though the log is already tombstoned', async () => {
      const name = `${MOVER} log`
      const logged = await logExerciseFromPayload(USER, payload(name, [100], [5]), TZ)
      let calls = 0
      const flaky = new Proxy(repo, { get: (t, p, r) => p === 'reconcilePersonalRecord'
        ? async (...a: [string, string]) => { if (calls++ === 0) throw new Error('boom'); return t.reconcilePersonalRecord(...a) }
        : Reflect.get(t, p, r) }) as typeof repo
      await expect(deleteExerciseLogWithRepo(flaky, USER, logged.exerciseLogId)).rejects.toThrow('boom')
      expect(await prRows(name)).toHaveLength(1)
      await deleteExerciseLogWithRepo(flaky, USER, logged.exerciseLogId)
      expect(await prRows(name)).toHaveLength(0)
    })
  })
})
