// The teardown helper for the scratch-database tests (#4552): no query may meet a backend that the
// drop terminated. Needs a Postgres (DATABASE_URL); makes and drops its own database.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Pool } from 'pg'
import { withDatabase } from '@/lib/data/postgres/__tests__/migration-test-lock'
import { dropScratchDatabase, endPoolWhenIdle, tearDownScratchDatabase } from './helpers/scratch-database'

const canRun = !!process.env.DATABASE_URL
const NAME = `scratch_teardown_4552_${process.pid}_${Date.now().toString(36)}`

const exists = async (admin: Pool) => (await admin.query('select count(*)::int as n from pg_database where datname = $1', [NAME])).rows[0].n === 1

describe.skipIf(!canRun)('scratch database teardown', () => {
  let admin: Pool
  beforeAll(() => {
    admin = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, 'postgres'), max: 1 })
    admin.on('error', () => {})
  })
  afterAll(async () => {
    await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`).catch(() => {})
    await admin.end().catch(() => {})
  })

  it('refuses to drop under a pool that is still open, and does not terminate it', async () => {
    await admin.query(`CREATE DATABASE ${NAME}`)
    const pool = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, NAME), max: 2 })
    const errors: unknown[] = []
    pool.on('error', e => errors.push(e))
    await pool.query('select 1')
    await expect(dropScratchDatabase(admin, NAME, 200)).rejects.toThrow(/still connected/)
    expect(await exists(admin)).toBe(true)
    expect((await pool.query('select 2 as n')).rows[0].n).toBe(2) // the backend was not killed
    expect(errors).toEqual([])
    await endPoolWhenIdle(pool)
    await dropScratchDatabase(admin, NAME)
    expect(await exists(admin)).toBe(false)
  })

  it('lets a query that is still running finish before the pool ends', async () => {
    await admin.query(`CREATE DATABASE ${NAME}`)
    const pool = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, NAME), max: 2 })
    const late = pool.query('select pg_sleep(0.3), 7 as n') // still in flight when the teardown begins
    await new Promise(r => setTimeout(r, 30))
    await endPoolWhenIdle(pool)
    expect((await late).rows[0].n).toBe(7)
    await dropScratchDatabase(admin, NAME)
    expect(await exists(admin)).toBe(false)
  })

  it('a teardown that finds a pool left open names it, and still leaves no database behind', async () => {
    await admin.query(`CREATE DATABASE ${NAME}`)
    const url = withDatabase(process.env.DATABASE_URL!, NAME)
    const pool = new Pool({ connectionString: url, max: 1 })
    const leaked = new Pool({ connectionString: url, max: 1 }) // the pool the test forgot to end
    leaked.on('error', () => {}) // the forced drop ends its connection; that is the point
    await pool.query('select 1')
    await leaked.query('select 1')
    const ownAdmin = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, 'postgres'), max: 1 })
    ownAdmin.on('error', () => {})
    let restored = 0
    await expect(tearDownScratchDatabase({ admin: ownAdmin, pool, name: NAME, restore: () => { restored++ } }, 300))
      .rejects.toThrow(/1 still connected: a pool in the test was not ended/)
    expect(await exists(admin)).toBe(false)
    expect(restored).toBe(1)
    expect(ownAdmin.ended).toBe(true)
    await leaked.end().catch(() => {})
  })

  it('a clean teardown drops the database, restores, and throws nothing', async () => {
    await admin.query(`CREATE DATABASE ${NAME}`)
    const pool = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, NAME), max: 2 })
    await pool.query('select 1')
    const ownAdmin = new Pool({ connectionString: withDatabase(process.env.DATABASE_URL!, 'postgres'), max: 1 })
    let restored = 0
    await tearDownScratchDatabase({ admin: ownAdmin, pool, name: NAME, restore: () => { restored++ } })
    expect(await exists(admin)).toBe(false)
    expect(restored).toBe(1)
  })
})
