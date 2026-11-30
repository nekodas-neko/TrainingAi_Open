// #4168 item 1: a workout re-upload that drops a middle set, reorders sets, or is sent with no
// `setLogIds` no longer fails on `set_logs (exercise_log_id, set_number)`. Real Postgres (skips
// without DATABASE_URL); the model is never called; fake users and lifts only.
//
// Which re-upload the phone can produce (read from source, `mobile/` is read only here):
//   - the native app (`mutationFor`, mobile/src/features/workouts/logging/workout.ts) and the
//     WebView (`completeExercise`, components/workout-screen.tsx) both mint one id per set once, send
//     `setLogIds` in set order, and a retry of an unsent outbox entry re-sends the same ids and numbers;
//   - the native app builds the payload at send time from the sets it has completed. Sets complete in
//     order, so that list is a prefix: a re-upload can be longer or shorter at the tail, never drop a
//     middle set;
//   - neither client ever omits `setLogIds`.
// So today's phones cannot produce the middle drop or the missing ids; a script, an older build or
// the stranded-workout rebuild (`buildWorkoutLogPayload`, which sends ids from local rows) can.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000004168')
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('workout re-upload against (exercise_log_id, set_number) (#4168)', () => {
  let pool: import('pg').Pool
  let logExerciseFromPayload: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ logExerciseFromPayload } = await import('@trainingai/shared/workout/log-exercise'))
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `reupload-${USER}@example.com`, TZ],
    )
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const base = () => ({ workoutSessionId: randomUUID(), exerciseLogId: randomUUID() })
  const body = (b: ReturnType<typeof base>, weights: number[], setLogIds?: string[], extra: Record<string, unknown> = {}) => ({
    sessionName: 'Reupload Test',
    exercise: 'Reupload Bench',
    weights,
    sets: weights.length,
    reps: weights.map(() => 8),
    ...b,
    ...(setLogIds ? { setLogIds } : {}),
    ...extra,
  })
  type Row = { id: string; set_number: number; weight_kg: number; deleted_at: Date | null; rpe: number | null }
  const rows = async (exerciseLogId: string) => (await pool.query(
    `SELECT id, set_number, weight_kg, deleted_at, rpe FROM set_logs WHERE exercise_log_id = $1 ORDER BY set_number`,
    [exerciseLogId])).rows as Row[]
  const live = async (exerciseLogId: string) => (await rows(exerciseLogId)).filter(r => r.deleted_at == null)

  it('a re-upload with set ids [a, c] of a log holding [a, b, c] saves, and b is tombstoned', async () => {
    const b = base()
    const [a, bId, c] = [randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 62.5, 65], [a, bId, c], { rpeValues: [7, 8, 9], rpeSources: ['rated', 'rated', 'rated'] }), TZ)
    await logExerciseFromPayload(USER, body(b, [60, 65], [a, c]), TZ)
    expect((await live(b.exerciseLogId)).map(r => [r.id, r.set_number, r.weight_kg])).toEqual([[a, 1, 60], [c, 2, 65]])
    const dropped = (await rows(b.exerciseLogId)).find(r => r.id === bId)!
    expect(dropped.deleted_at).not.toBeNull()
    expect(dropped.rpe).toBeNull()
  })

  it('a re-upload with no setLogIds updates the stored sets in place, never a second row at a number', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 60, 60], ids), TZ)
    await logExerciseFromPayload(USER, body(b, [61, 62, 63]), TZ)
    expect((await live(b.exerciseLogId)).map(r => [r.id, r.set_number, r.weight_kg])).toEqual([[ids[0], 1, 61], [ids[1], 2, 62], [ids[2], 3, 63]])
  })

  it('a re-upload that swaps two sets saves', async () => {
    const b = base()
    const [a, c] = [randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 70], [a, c]), TZ)
    await logExerciseFromPayload(USER, body(b, [70, 60], [c, a]), TZ)
    expect((await live(b.exerciseLogId)).map(r => [r.id, r.set_number, r.weight_kg])).toEqual([[c, 1, 70], [a, 2, 60]])
  })

  it('an identical re-upload (the outbox retry the phone does send) changes no number and tombstones nothing', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 60, 60], ids), TZ)
    await logExerciseFromPayload(USER, body(b, [60, 60, 60], ids), TZ)
    const all = await rows(b.exerciseLogId)
    expect(all.map(r => [r.id, r.set_number, r.deleted_at])).toEqual(ids.map((id, i) => [id, i + 1, null]))
  })
})
