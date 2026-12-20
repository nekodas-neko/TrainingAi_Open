// #4932 item 6: updateActivityType builds its patch field by field. A key that is not one of the
// four editable fields never reaches `.set()`. Runs against the local dev Postgres only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const ID = 'test-fields-4932'

describe.skipIf(!canRun)('updateActivityType patch', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(`DELETE FROM activity_types WHERE id IN ($1, 'hijacked-4932')`, [ID])
    await pool.query(
      `INSERT INTO activity_types (id, label, icon, is_distance_based, sort_order) VALUES ($1, 'Before', 'x', false, 900)`, [ID])
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM activity_types WHERE id IN ($1, 'hijacked-4932')`, [ID])
  })

  it('updates the four editable fields', async () => {
    const row = await repo.updateActivityType(ID, { label: 'After', sortOrder: 901 })
    expect(row).toMatchObject({ id: ID, label: 'After', sortOrder: 901 })
  })

  it('never lets an unknown key reach the update', async () => {
    const row = await repo.updateActivityType(ID, { label: 'Again', id: 'hijacked-4932', bogus: 1 } as never)
    expect(row.id).toBe(ID)
    expect(row.label).toBe('Again')
    const moved = await pool.query(`SELECT 1 FROM activity_types WHERE id = 'hijacked-4932'`)
    expect(moved.rowCount).toBe(0)
  })

  it('refuses a patch with no editable field, with a 400 rather than a driver error', async () => {
    await expect(repo.updateActivityType(ID, { id: 'hijacked-4932' } as never)).rejects.toMatchObject({ status: 400 })
  })
})
