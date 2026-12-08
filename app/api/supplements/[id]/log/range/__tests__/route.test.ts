// #4339: the readback a phone uses to confirm an edited or deleted past dose. Runs the route for real
// against a real Postgres (DATABASE_URL). Made-up names and numbers only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'

const authUser = { id: '' as string | null }
vi.mock('@/auth', () => ({ auth: async () => (authUser.id ? { user: { id: authUser.id, timezone: 'Australia/Brisbane' } } : null) }))
const limit = { allow: true }
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => limit.allow }))

const canRun = !!process.env.DATABASE_URL
const OWNER = '00000000-0000-4000-8000-0000433900b1'
const STRANGER = '00000000-0000-4000-8000-0000433900b2'

describe.skipIf(!canRun)('GET /api/supplements/[id]/log/range (#4339)', () => {
  let pool: import('pg').Pool
  let supId = ''
  let otherSupId = ''

  const get = async (id: string, query: string) => {
    const { GET } = await import('./../route')
    return GET(new NextRequest(`http://localhost/api/supplements/${id}/log/range?${query}`), { params: Promise.resolve({ id }) })
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[OWNER, STRANGER]])
    for (const u of [OWNER, STRANGER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `range-4339-${u}@example.com`])
    }
    supId = (await pool.query(`INSERT INTO supplements (user_id, name) VALUES ($1,'Range Test A') RETURNING id`, [OWNER])).rows[0].id
    otherSupId = (await pool.query(`INSERT INTO supplements (user_id, name) VALUES ($1,'Range Test B') RETURNING id`, [OWNER])).rows[0].id
    const log = (sup: string, date: string, amount: number, deleted = false) => pool.query(
      `INSERT INTO supplement_logs (supplement_id, user_id, log_date, amount, unit, source, deleted_at)
       VALUES ($1,$2,$3,$4,'g','manual', ${deleted ? 'now()' : 'NULL'})`, [sup, OWNER, date, amount])
    await log(supId, '2026-10-09', 3)
    await log(supId, '2026-10-10', 5)
    await log(supId, '2026-10-12', 7, true)
    await log(supId, '2026-11-30', 2)
    await log(otherSupId, '2026-10-10', 1)
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[OWNER, STRANGER]])
  })

  it('answers one supplement\'s rows in the range, tombstones included, uncached', async () => {
    authUser.id = OWNER
    const res = await get(supId, 'from=2026/10/09&to=2026-10-12')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const { logs } = await res.json() as { logs: { supplementId: string; logDate: string; amount: number; deletedAt: string | null }[] }
    expect(logs.map(l => [l.logDate, l.amount, l.deletedAt === null])).toEqual([
      ['2026-10-09', 3, true], ['2026-10-10', 5, true], ['2026-10-12', 7, false],
    ])
    expect(logs.every(l => l.supplementId === supId)).toBe(true)
  })

  it('a single day reads one row', async () => {
    authUser.id = OWNER
    const { logs } = await (await get(supId, 'from=2026-10-10&to=2026-10-10')).json() as { logs: unknown[] }
    expect(logs).toHaveLength(1)
  })

  it('another user\'s supplement answers 404, and no session answers 401', async () => {
    authUser.id = STRANGER
    expect((await get(supId, 'from=2026-10-10&to=2026-10-10')).status).toBe(404)
    authUser.id = null
    expect((await get(supId, 'from=2026-10-10&to=2026-10-10')).status).toBe(401)
  })

  it('refuses a bad id, a bad or missing date, a reversed range, and an over-wide range', async () => {
    authUser.id = OWNER
    expect((await get('not-a-uuid', 'from=2026-10-10&to=2026-10-10')).status).toBe(400)
    for (const q of ['', 'from=2026-10-10', 'from=2026-02-31&to=2026-03-01', 'from=2026-10-10&to=2026-10-09',
      'from=2024-01-01&to=2026-01-01']) {
      expect((await get(supId, q)).status, q).toBe(400)
    }
  })

  it('is rate limited', async () => {
    authUser.id = OWNER
    limit.allow = false
    try { expect((await get(supId, 'from=2026-10-10&to=2026-10-10')).status).toBe(429) } finally { limit.allow = true }
  })
})
