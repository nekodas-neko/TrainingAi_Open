// #5255: an edit for a food log deleted elsewhere writes nothing and says it was skipped, so the
// phone drops its change instead of waiting for a read-back that can never show the food.
//
// Runs only against a real local dev Postgres, skips cleanly in CI without DATABASE_URL.
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const ids = vi.hoisted(() => ({
  a: '00000000-0000-4000-8000-000000005255',
  b: '00000000-0000-4000-8000-000000005256',
}))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: ids.a, timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, rateLimitRetryAfterSeconds: () => 1 }))

const canRun = !!process.env.DATABASE_URL
const WARNING = 'skipped: the food log was deleted'
const DAY = '2026-12-01'

describe.skipIf(!canRun)('food log edit after delete (#5255)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let foodId: string
  let mealTypeId: string

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const [id, email] of [[ids.a, 'fl-del-a'], [ids.b, 'fl-del-b']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`,
        [id, `${email}@example.com`],
      )
    }
    const item = await repo.createFoodItem(ids.a, {
      name: 'Test oats', servingSizeG: 40, calories: 150, proteinG: 5, carbsG: 27, fatG: 3,
      source: 'manual', region: 'AU',
    })
    foodId = item.id
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM food_logs WHERE user_id = ANY($1::uuid[])`, [[ids.a, ids.b]])
    await pool.query(`DELETE FROM meal_types WHERE user_id = ANY($1::uuid[])`, [[ids.a, ids.b]])
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Test lunch', 1) RETURNING id`, [ids.a],
    )
    mealTypeId = rows[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    for (const table of ['food_logs', 'meal_types', 'food_items']) {
      await pool.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [[ids.a, ids.b]])
    }
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[ids.a, ids.b]])
  })

  const logId = () => crypto.randomUUID()
  const edit = (mut: string, id: string, quantityMultiplier: number) => ({
    id: mut, domain: 'food_logs' as const, date: DAY,
    payload: { id, mealTypeId, foodItemId: foodId, quantityMultiplier },
  })
  const remove = (mut: string, id: string) => ({
    id: mut, domain: 'food_logs' as const, date: DAY, payload: { id, deleted: true },
  })
  const push = (...mutations: ReturnType<typeof edit | typeof remove>[]) =>
    repo.pushMutations(ids.a, mutations as never)
  const row = async (id: string) =>
    (await pool.query(`SELECT quantity_multiplier::float AS qty, updated_at, deleted_at FROM food_logs WHERE id = $1`, [id])).rows[0]
  const skipped = (mut: string) => ({ id: mut, domain: 'food_logs', date: DAY, warning: WARNING })
  const made = async (quantity = 1) => {
    const id = logId()
    await push(edit('make', id, quantity))
    return id
  }

  it('writes nothing to a deleted log and says the edit was skipped', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)
    const before = await row(id)

    const res = await push(edit('m1', id, 3))

    expect(res.errors).toEqual([])
    expect(res.processed).toBe(1)
    expect(res.warnings).toEqual([skipped('m1')])
    expect(await row(id)).toEqual(before)
  })

  it('says the same when the meal type went with the delete', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)
    await pool.query(`UPDATE meal_types SET deleted_at = now() WHERE id = $1`, [mealTypeId])

    const res = await push(edit('m1', id, 3))

    expect(res.errors).toEqual([])
    expect(res.warnings).toEqual([skipped('m1')])
  })

  it('two queued edits are each skipped', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)

    const res = await push(edit('m1', id, 2), edit('m2', id, 3))

    expect(res.processed).toBe(2)
    expect(res.warnings).toEqual([skipped('m1'), skipped('m2')])
    expect((await row(id)).qty).toBe(1)
  })

  it('a create sent again after its answer was lost is skipped once the log is deleted', async () => {
    const id = logId()
    await push(edit('m1', id, 2))
    await repo.deleteFoodLog(id, ids.a)

    const res = await push(edit('m1', id, 2))

    expect(res.warnings).toEqual([skipped('m1')])
    expect((await row(id)).deleted_at).not.toBeNull()
  })

  it('edit, delete, edit in one push: the first applies and the last is skipped', async () => {
    const id = await made()

    const res = await push(edit('m1', id, 2), remove('m2', id), edit('m3', id, 3))

    expect(res.processed).toBe(3)
    expect(res.warnings).toEqual([skipped('m3')])
    expect(await row(id)).toMatchObject({ qty: 2 })
    expect((await row(id)).deleted_at).not.toBeNull()
  })

  it('a delete after an edit, and a delete sent twice, say nothing', async () => {
    const id = await made()
    const res = await push(edit('m1', id, 2), remove('m2', id), remove('m2', id))
    expect(res.errors).toEqual([])
    expect(res.warnings ?? []).toEqual([])
  })

  it('Undo adds the food again under a new id', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)
    const again = logId()

    const res = await push(edit('m1', again, 1))

    expect(res.warnings ?? []).toEqual([])
    expect((await row(again)).deleted_at).toBeNull()
  })

  it('an id that never existed is added, and somebody else\'s deleted log answers as before', async () => {
    const theirs = logId()
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Their lunch', 1) RETURNING id`, [ids.b],
    )
    await pool.query(
      `INSERT INTO food_logs (id, user_id, date, meal_type_id, food_item_id, quantity_multiplier, deleted_at)
       VALUES ($1, $2, $3, $4, $5, 1, now())`,
      [theirs, ids.b, DAY, rows[0].id, foodId],
    )
    const before = await row(theirs)

    const res = await push(edit('m1', theirs, 4), edit('m2', logId(), 1))

    expect(res.warnings ?? []).toEqual([])
    expect(res.errors.map(e => e.id)).toEqual(['m1'])
    expect(res.processed).toBe(1)
    expect(await row(theirs)).toEqual(before)
  })

  it('the push route files no fault for the skip', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)
    const count = async () => (await pool.query(`SELECT count(*)::int AS n FROM error_events WHERE user_id = $1`, [ids.a])).rows[0].n
    const before = await count()
    const { POST } = await import('@/app/api/sync/push/route')

    const res = await POST(new NextRequest('http://localhost/api/sync/push', {
      method: 'POST', body: JSON.stringify({ mutations: [edit('m1', id, 3)] }),
    }))

    expect((await res.json()).warnings).toEqual([skipped('m1')])
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(await count()).toBe(before)
  })

  it('skips an edit to a deleted supplement the same way, and not a create', async () => {
    const id = logId()
    const supplement = (mut: string, name: string) => ({ id: mut, domain: 'supplements' as const, date: DAY, payload: { id, name } })
    const made = await repo.pushMutations(ids.a, [supplement('s1', 'Test tablet')] as never)
    expect(made.warnings ?? []).toEqual([])
    await repo.deleteSupplement(id, ids.a)
    const read = async () => (await pool.query(`SELECT name, active, updated_at, deleted_at FROM supplements WHERE id = $1`, [id])).rows[0]
    const before = await read()

    const res = await repo.pushMutations(ids.a, [supplement('s2', 'Renamed tablet')] as never)

    expect(res.errors).toEqual([])
    expect(res.processed).toBe(1)
    expect(res.warnings).toEqual([{ id: 's2', domain: 'supplements', date: DAY, warning: 'skipped: the supplement was deleted' }])
    expect(await read()).toEqual(before)
    await pool.query(`DELETE FROM supplements WHERE id = $1`, [id])
  })

  it('the web edit route answers a deleted log as deleted and writes nothing', async () => {
    const id = await made()
    await repo.deleteFoodLog(id, ids.a)
    const before = await row(id)
    const { PATCH } = await import('@/app/api/nutrition/food-logs/[id]/route')
    const patch = (target: string) => PATCH(
      new Request(`http://localhost/api/nutrition/food-logs/${target}`, {
        method: 'PATCH', body: JSON.stringify({ quantityMultiplier: 3 }),
      }),
      { params: Promise.resolve({ id: target }) },
    )

    const res = await patch(id)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id, deleted: true })
    expect(await row(id)).toEqual(before)
    expect((await patch(logId())).status).toBe(404)
  })

  it('the supplement edit route answers a deleted supplement as deleted and writes nothing', async () => {
    const id = logId()
    await repo.createSupplement(ids.a, { id, name: 'Test tablet', dose: null, reminderEnabled: false, reminderTime: null, sortOrder: 0, active: true })
    await repo.deleteSupplement(id, ids.a)
    const read = async () => (await pool.query(`SELECT name, active, updated_at FROM supplements WHERE id = $1`, [id])).rows[0]
    const before = await read()
    const { PATCH } = await import('@/app/api/supplements/[id]/route')
    const patch = (target: string) => PATCH(
      new NextRequest(`http://localhost/api/supplements/${target}`, { method: 'PATCH', body: JSON.stringify({ active: true }) }),
      { params: Promise.resolve({ id: target }) },
    )

    const res = await patch(id)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id, deleted: true })
    expect(await read()).toEqual(before)
    expect((await patch(logId())).status).toBe(404)
    await pool.query(`DELETE FROM supplements WHERE id = $1`, [id])
  })
})
