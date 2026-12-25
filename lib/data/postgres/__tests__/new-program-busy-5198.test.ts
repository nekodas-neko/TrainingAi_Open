// #5198: saving a NEW program waits for the account row too, so a wait past the bound must answer busy
// (409), as a save of an existing program does, not the database's 55P03. Needs DATABASE_URL. Made-up names.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { isBusyError } from '@trainingai/shared/errors'
import type { Program } from '@trainingai/shared/types/program'
import { lockWait } from '@/lib/coach/lock-wait'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000519802'

describe.skipIf(!canRun)('saving a new program while the account row is held (#5198)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepositoryAsync>>
  const before = lockWait.ms

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`,
      [USER, `new-busy-5198-${USER}@example.com`])
    lockWait.ms = 200
  })

  afterAll(async () => {
    lockWait.ms = before
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('answers busy and writes nothing', async () => {
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [USER])
      const program = { name: 'Spring', isActive: false, sessions: [] } as unknown as Program
      const err = await repo.saveProgram(USER, program).then(() => null, (e: unknown) => e)
      expect(isBusyError(err), String((err as Error)?.message)).toBe(true)
      expect((err as { status?: number }).status).toBe(409)
    } finally {
      await holder.query('ROLLBACK')
      holder.release()
    }
    const { rows } = await pool.query(`SELECT 1 FROM programs WHERE user_id = $1`, [USER])
    expect(rows).toHaveLength(0)
  })
})
