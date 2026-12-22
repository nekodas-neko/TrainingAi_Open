// #4648 — a deleted supplement's past doses still count on the days they were taken.
// Real Postgres, made-up accounts. Skips cleanly with no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const id = (n: number) => `00000000-0000-4000-8000-0000000fe1${String(n).padStart(2, '0')}`
const ME = id(1)
const OTHER = id(2)
const SUP_ACTIVE = id(11)
const SUP_DELETED = id(12)
const SUP_OTHERS = id(13)

describe.skipIf(!canRun)('listSupplementDaysTakenInRange (#4648)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>

  beforeAll(async () => {
    const { Pool } = await import('pg')
    pool = new Pool({ connectionString: process.env.DATABASE_URL })
    await clean()
    for (const [uid, email] of [[ME, 'bd-me@example.test'], [OTHER, 'bd-other@example.test']]) {
      await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [uid, email])
    }
    await pool.query(
      `INSERT INTO supplements (id, user_id, name, deleted_at) VALUES
        ($1, $4, 'Alpha', NULL), ($2, $4, 'Bravo', now()), ($3, $5, 'Charlie', NULL)`,
      [SUP_ACTIVE, SUP_DELETED, SUP_OTHERS, ME, OTHER],
    )
    await pool.query(
      `INSERT INTO supplement_logs (supplement_id, user_id, log_date, deleted_at, source) VALUES
        ($1, $4, '2026-10-08', NULL, 'manual'), ($1, $4, '2026-10-08', NULL, 'meal'),
        ($2, $4, '2026-10-08', NULL, 'manual'), ($2, $4, '2026-10-07', now(), 'manual'),
        ($3, $5, '2026-10-08', NULL, 'manual')`,
      [SUP_ACTIVE, SUP_DELETED, SUP_OTHERS, ME, OTHER],
    )
    const { getRepository } = await import('@/lib/data')
    repo = await getRepository()
  })
  afterAll(async () => { await clean(); await pool?.end() })
  async function clean() {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[ME, OTHER]])
  }

  it('counts a dose of a deleted supplement, once per supplement per day, and no tombstoned log', async () => {
    const rows = await repo.listSupplementDaysTakenInRange(ME, '2026-10-01', '2026-10-10')
    const key = (r: { supplementId: string; logDate: string }) => `${r.supplementId}@${r.logDate}`
    expect(rows.map(key).sort()).toEqual([`${SUP_ACTIVE}@2026-10-08`, `${SUP_DELETED}@2026-10-08`].sort())
  })

  it('reads nothing of another account and respects the range', async () => {
    expect(await repo.listSupplementDaysTakenInRange(ME, '2026-10-09', '2026-10-10')).toEqual([])
    const theirs = await repo.listSupplementDaysTakenInRange(OTHER, '2026-10-01', '2026-10-10')
    expect(theirs.map((r) => r.supplementId)).toEqual([SUP_OTHERS])
  })
})
