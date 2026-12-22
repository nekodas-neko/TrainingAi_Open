// #4943 — a new friend code on request. Real Postgres, made-up accounts, the real limiter.
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const RAE = '00000000-0000-4000-8000-000000f49433'
const SOL = '00000000-0000-4000-8000-000000f49434'
const ALL = [RAE, SOL]

const { session } = vi.hoisted(() => ({ session: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (session.user ? { user: { id: session.user } } : null)),
}))

describe.skipIf(!canRun)('POST /api/user/friend-code (#4943)', () => {
  let pool: import('pg').Pool
  const codeOf = async (id: string) =>
    (await pool.query(`SELECT friend_code FROM users WHERE id = $1`, [id])).rows[0].friend_code as string
  const wipe = async () => {
    const limiter = await import('@/lib/rate-limit')
    await limiter._awaitRateLimitFlushes()
    limiter._resetRateLimitL1()
    await pool.query(`DELETE FROM rate_limits WHERE key = ANY($1)`, [ALL.map(id => `friend-code-new:${id}`)])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
  }
  const post = async (body?: unknown) => {
    const { POST } = await import('@/app/api/user/friend-code/route')
    return (POST as (req: Request) => Promise<Response>)(new Request('http://localhost/api/user/friend-code', {
      method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }))
  }

  beforeAll(async () => { pool = (await import('@/lib/data/postgres/client')).getPool() })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    session.user = null
    await wipe()
    for (const [id, code] of [[RAE, 'TAI-RARARARA'], [SOL, 'TAI-SQSQSQSQ']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3)`,
        [id, `new-code-4943-${id.slice(-4)}@example.com`, code])
    }
  })

  it('replaces the caller’s code and returns it, whatever the request says', async () => {
    session.user = RAE
    const res = await post({ userId: SOL, friendCode: 'TAI-AAAAAAAA' })
    const { friendCode } = await res.json()
    expect([res.status, res.headers.get('Cache-Control')]).toEqual([200, 'private, no-store'])
    expect(friendCode).toMatch(/^TAI-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/)
    expect(friendCode).not.toBe('TAI-RARARARA')
    expect(await codeOf(RAE)).toBe(friendCode)
    expect(await codeOf(SOL)).toBe('TAI-SQSQSQSQ')
  })

  it('allows five a day', async () => {
    session.user = RAE
    for (let i = 0; i < 5; i++) expect((await post()).status).toBe(200)
    const code = await codeOf(RAE)
    const refused = await post()
    expect([refused.status, refused.headers.get('Cache-Control')]).toEqual([429, 'private, no-store'])
    expect(await codeOf(RAE)).toBe(code)
    session.user = SOL
    expect((await post()).status).toBe(200)
  })

  it('refuses a signed-out caller', async () => {
    const res = await post()
    expect([res.status, res.headers.get('Cache-Control')]).toEqual([401, 'private, no-store'])
    expect([await codeOf(RAE), await codeOf(SOL)]).toEqual(['TAI-RARARARA', 'TAI-SQSQSQSQ'])
  })
})
