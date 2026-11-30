// #3789 — routes that need only an exercise's name and type read `listExerciseNameTypes` instead of
// `listExerciseLibrary` (every column). Readers key the result by name, so the lighter read must
// return the same rows, the same types, in the same order.
//
// Runs only against a real local dev Postgres.
import { describe, it, expect, afterAll } from 'vitest'
import { testName } from '@/lib/__tests__/test-ids'

const canRun = !!process.env.DATABASE_URL
const SALT = testName('3789').split(' ')[1]
const NAMES = [`zz 3789 Case Pair ${SALT}`, `ZZ 3789 case pair ${SALT}`, `zz 3789 Bodyweight ${SALT}`]

describe.skipIf(!canRun)('listExerciseNameTypes is listExerciseLibrary\'s names and types, in its order', () => {
  afterAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    await getPool().query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [NAMES])
  })

  it('agrees entry for entry', async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    await getPool().query(
      `INSERT INTO exercise_library (name, muscles, exercise_type) VALUES ($1, '[]'::jsonb, 'weighted'), ($2, '[]'::jsonb, 'bodyweight'), ($3, '[]'::jsonb, 'bodyweight') ON CONFLICT (name) DO NOTHING`,
      NAMES,
    )
    const repo = await getRepository()
    const [full, light] = await Promise.all([repo.listExerciseLibrary(), repo.listExerciseNameTypes()])
    expect(light.length).toBeGreaterThanOrEqual(3)
    expect(light).toEqual(full.map(e => ({ name: e.name, exerciseType: e.exerciseType })))
  })
})
