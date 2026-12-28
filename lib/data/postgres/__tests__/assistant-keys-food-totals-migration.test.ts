// #5287. `assistant_keys_areas_check` also allows `food_totals`, and only on its own: a key is
// either totals-only or a set of areas.
//
// `food_totals` is deliberately not in `ASSISTANT_AREAS` yet. That constant is what the server
// accepts and the phone's key screen lists, and nothing can use a totals-only key until its route
// exists. So the database allows one value more than the constant names.
//
// Runs only against a real local dev Postgres — skips cleanly without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest'
import { randomBytes } from 'crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSISTANT_AREAS } from '@trainingai/shared/assistant/key'
import { migrationTestLock, runMigrationSql } from './migration-test-lock'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000052871'

const migrationSql = () =>
  readFileSync(join(process.cwd(), 'lib/data/postgres/migrations/202612281230_assistant_keys_food_totals.sql'), 'utf8')

/**
 * The constraint as 202612222327 made it, to start from the state the migration meets. `NOT VALID`:
 * other test files commit `food_totals` keys to the same database, and adding the old list must not
 * fail on their rows.
 */
const BEFORE = `ALTER TABLE assistant_keys
  DROP CONSTRAINT IF EXISTS assistant_keys_areas_check,
  ADD CONSTRAINT assistant_keys_areas_check CHECK (
    cardinality(areas) >= 1
    AND areas <@ ARRAY['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries']::text[]
  ) NOT VALID;`

describe.skipIf(!canRun)('assistant_keys food_totals migration (#5287)', () => {
  let pool: import('pg').Pool
  const lock = migrationTestLock(() => pool)

  const insert = (areas: (string | null)[]) =>
    pool.query(
      `INSERT INTO assistant_keys (user_id, name, key_hash, last4, areas)
       VALUES ($1, 'Desktop', $2, 'abcd', $3::text[]) RETURNING *`,
      [USER, randomBytes(32).toString('hex'), areas],
    )
  const refused = { code: '23514', constraint: 'assistant_keys_areas_check' }
  const rows = async () =>
    (await pool.query(`SELECT * FROM assistant_keys WHERE user_id = $1 ORDER BY id`, [USER])).rows

  beforeAll(async () => {
    const { getPool, ensureSchema } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await ensureSchema()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'food-totals-5287@example.com', 'x', 'Australia/Brisbane')`,
      [USER],
    )
  })

  beforeEach(async () => {
    await lock.acquire()
    await pool.query(`DELETE FROM assistant_keys WHERE user_id = $1`, [USER])
  })

  afterEach(async () => { await lock.release() })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('accepts food_totals on its own', async () => {
    const { rows: [row] } = await insert(['food_totals'])
    expect(row.areas).toEqual(['food_totals'])
  })

  it('still accepts every old area, alone and in any combination', async () => {
    // Every non-empty subset of the constant: 63 of them.
    const subsets = Array.from({ length: 2 ** ASSISTANT_AREAS.length - 1 }, (_, i) =>
      ASSISTANT_AREAS.filter((_area, bit) => (i + 1) & (1 << bit)))
    for (const areas of subsets) await insert(areas)
    expect(await rows()).toHaveLength(63)
  })

  it.each([
    ['food_totals with food', ['food_totals', 'food']],
    ['food before food_totals', ['food', 'food_totals']],
    ['food_totals with every other area', [...ASSISTANT_AREAS, 'food_totals']],
    ['food_totals twice', ['food_totals', 'food_totals']],
    ['food_totals with a null', ['food_totals', null]],
    ['an empty list', []],
    ['an unknown area', ['everything']],
    ['an unknown area beside a known one', ['food', 'everything']],
  ])('refuses %s', async (_label, areas) => {
    await expect(insert(areas)).rejects.toMatchObject(refused)
  })

  it('refuses an update that adds another area to a totals-only key', async () => {
    const { rows: [row] } = await insert(['food_totals'])
    await expect(
      pool.query(`UPDATE assistant_keys SET areas = areas || 'body'::text WHERE id = $1`, [row.id]),
    ).rejects.toMatchObject(refused)
  })

  it('leaves existing rows as they were, and is safe to run twice', async () => {
    await insert(['body', 'food'])
    await insert(['injuries'])
    const before = await rows()

    await runMigrationSql(pool, `${BEFORE}\n${migrationSql()}`)
    expect(await rows()).toEqual(before)
    await runMigrationSql(pool, migrationSql())
    expect(await rows()).toEqual(before)

    await insert(['food_totals'])
    await expect(insert(['food_totals', 'food'])).rejects.toMatchObject(refused)
  })
})
