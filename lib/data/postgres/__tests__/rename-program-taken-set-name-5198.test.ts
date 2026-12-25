// #5198: renaming a program also renames its own phase set. When another set of the person's already has that
// name, the program is saved and its set takes the next free one. Needs DATABASE_URL. Made-up names only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000519801'

describe.skipIf(!canRun)('renaming a program onto a taken phase-set name (#5198)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepositoryAsync>>

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`,
      [USER, `rename-5198-${USER}@example.com`])
  })

  afterAll(async () => {
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('saves the program and gives its set a free name, which it keeps on the next save', async () => {
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name, is_active, phase_mode) VALUES ($1, 'Winter', true, 'automatic') RETURNING id`, [USER])).rows[0].id
    const own = (await pool.query(
      `INSERT INTO phase_sets (user_id, name, owner_program_id, template_base_name) VALUES ($1, 'Base (Winter)', $2, 'Base') RETURNING id`,
      [USER, program])).rows[0].id
    await pool.query(`UPDATE programs SET phase_set_id = $2 WHERE id = $1`, [program, own])
    await pool.query(`INSERT INTO phase_sets (user_id, name) VALUES ($1, 'Base (Summer)'), ($1, 'Base (Summer) (2)')`, [USER])

    const names = async () => (await pool.query(`SELECT name FROM phase_sets WHERE id = $1`, [own])).rows[0].name
    const save = async () => {
      const [stored] = await repo.listPrograms(USER)
      return repo.saveProgram(USER, { ...stored, name: 'Summer' })
    }
    expect((await save()).name).toBe('Summer')
    expect(await names()).toBe('Base (Summer) (3)')
    await save()
    expect(await names()).toBe('Base (Summer) (3)')
  })
})
