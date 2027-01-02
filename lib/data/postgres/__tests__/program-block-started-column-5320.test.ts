// #5320 — the column for when a block was last started by hand: nullable, no default (so adding it rewrites nothing),
// safe to run twice, and visible to claude_ro. Runs only against a real local dev Postgres.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const canRun = !!process.env.DATABASE_URL
const DIR = join(process.cwd(), 'lib/data/postgres/migrations')

describe.skipIf(!canRun)('programs.block_started_at (#5320)', () => {
  let pool: import('pg').Pool

  beforeAll(async () => {
    const { getPool, ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    pool = getPool()
  })

  const columns = async (schema: string) => (await pool.query(
    `SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = 'programs' AND column_name = 'block_started_at'`,
    [schema])).rows

  it('is a nullable time with no default', async () => {
    expect(await columns('public')).toEqual([
      { data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
    ])
  })

  it('can run again over a database that already has it', async () => {
    const file = readdirSync(DIR).find(f => f.endsWith('_program_block_started_at.sql'))!
    await pool.query(readFileSync(join(DIR, file), 'utf-8'))
    expect(await columns('public')).toHaveLength(1)
  })

  it('is exposed by the claude_ro view', async () => {
    expect(await columns('claude_ro')).toHaveLength(1)
  })
})
