// #4188 items 1 to 3: a set upload that names a tombstoned set brings it back; a trailing dropped set
// is tombstoned like a middle one; a replay that drops a set takes it off `user_stats.total_sets`;
// two first uploads at once with no `setLogIds` both save. Real Postgres (skips without DATABASE_URL);
// no model call; made-up user and lift.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000004188')
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('set upload edges (#4188)', () => {
  let pool: import('pg').Pool
  let logExerciseFromPayload: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ logExerciseFromPayload } = await import('@trainingai/shared/workout/log-exercise'))
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `edges-${USER}@example.com`, TZ],
    )
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM user_stats WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const base = () => ({ workoutSessionId: randomUUID(), exerciseLogId: randomUUID() })
  const body = (b: ReturnType<typeof base>, weights: number[], setLogIds?: string[]) => ({
    sessionName: 'Edges Test', exercise: 'Edges Bench', weights, sets: weights.length,
    reps: weights.map(() => 8), ...b, ...(setLogIds ? { setLogIds } : {}),
  })
  const rows = async (id: string) => (await pool.query(
    `SELECT id, set_number, weight_kg, deleted_at FROM set_logs WHERE exercise_log_id = $1 ORDER BY set_number`, [id])).rows as
    { id: string; set_number: number; weight_kg: number; deleted_at: Date | null }[]
  const live = async (id: string) => (await rows(id)).filter(r => r.deleted_at == null)
  const totalSets = async () => Number((await pool.query(`SELECT total_sets FROM user_stats WHERE user_id = $1`, [USER])).rows[0]?.total_sets ?? 0)

  it('an upload that names a tombstoned set brings it back (the phone says the set exists)', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 61, 62, 63], ids), TZ)
    await logExerciseFromPayload(USER, body(b, [60, 62, 63], [ids[0], ids[2], ids[3]]), TZ)
    expect((await live(b.exerciseLogId)).map(r => r.id)).toEqual([ids[0], ids[2], ids[3]])
    const before = await totalSets()
    await logExerciseFromPayload(USER, body(b, [60, 61, 62, 63], ids), TZ)
    expect((await live(b.exerciseLogId)).map(r => [r.id, r.set_number])).toEqual(ids.map((id, i) => [id, i + 1]))
    expect(await totalSets()).toBe(before + 1)
  })

  it('a trailing dropped set is tombstoned, and total_sets falls by the sets dropped', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 61, 62], ids), TZ)
    const before = await totalSets()
    await logExerciseFromPayload(USER, body(b, [60], [ids[0]]), TZ)
    const all = await rows(b.exerciseLogId)
    expect(all.filter(r => r.deleted_at == null).map(r => r.id)).toEqual([ids[0]])
    expect(all.filter(r => r.deleted_at != null).map(r => r.id).sort()).toEqual([ids[1], ids[2]].sort())
    expect(await totalSets()).toBe(before - 2)
    // the same upload again drops nothing more
    await logExerciseFromPayload(USER, body(b, [60], [ids[0]]), TZ)
    expect(await totalSets()).toBe(before - 2)
  })

  it('two first uploads at once with no setLogIds both save, one live row per number', async () => {
    const b = base()
    const results = await Promise.allSettled(
      [0, 1, 2, 3].map(() => logExerciseFromPayload(USER, body(b, [60, 61, 62]), TZ)))
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
    expect((await live(b.exerciseLogId)).map(r => r.set_number)).toEqual([1, 2, 3])
  })

  it('a replayed upload under a deleted exercise log writes no sets, revives none, counts none', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    await logExerciseFromPayload(USER, body(b, [60, 61, 62], ids), TZ)
    await pool.query(`UPDATE exercise_logs SET deleted_at = now() WHERE id = $1`, [b.exerciseLogId])
    await pool.query(`UPDATE set_logs SET deleted_at = now() WHERE exercise_log_id = $1`, [b.exerciseLogId])
    const before = await totalSets()
    await logExerciseFromPayload(USER, body(b, [60, 61, 62], ids), TZ)
    expect(await live(b.exerciseLogId)).toEqual([])
    expect((await pool.query(`SELECT deleted_at FROM exercise_logs WHERE id = $1`, [b.exerciseLogId])).rows[0].deleted_at).not.toBeNull()
    expect(await totalSets()).toBe(before)
  })

  it('four concurrent first uploads that share setLogIds add the 3 sets once to total_sets', async () => {
    const b = base()
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    const before = await totalSets()
    const results = await Promise.allSettled(
      [0, 1, 2, 3].map(() => logExerciseFromPayload(USER, body(b, [60, 61, 62], ids), TZ)))
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
    expect((await live(b.exerciseLogId)).length).toBe(3)
    expect(await totalSets()).toBe(before + 3)
  })
})
