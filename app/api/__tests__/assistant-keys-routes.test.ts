// #5019. The routes that make, list and revoke a person's assistant keys, against a real Postgres.
// Only the session is stubbed. Skips cleanly without DATABASE_URL.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; signedInAt?: number } }))
vi.mock('@/auth', () => ({ auth: async () => session.current }))

const canRun = !!process.env.DATABASE_URL
const USER_A = '00000000-0000-4000-8000-0000000501a2'
const USER_B = '00000000-0000-4000-8000-0000000501b2'

describe.skipIf(!canRun)('assistant key routes (#5019)', () => {
  let pool: import('pg').Pool
  let list: typeof import('../assistant-keys/route')
  let one: typeof import('../assistant-keys/[id]/route')
  const raw = (sql: string, params: unknown[] = []) => pool.query(sql, params)
  const signIn = (id: string, signedInAt = Math.floor(Date.now() / 1000)) => { session.current = { user: { id }, signedInAt } }
  const post = (body: unknown) => list.POST(new NextRequest('http://localhost/api/assistant-keys', {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  }))
  const revoke = (id: string) => one.DELETE(new NextRequest(`http://localhost/api/assistant-keys/${id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id }) })
  const listKeys = async () => (await (await list.GET(new NextRequest('http://localhost/api/assistant-keys'))).json()).keys as { id: string; status: string; name: string }[]

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    await getRepository()
    list = await import('../assistant-keys/route')
    one = await import('../assistant-keys/[id]/route')
    for (const id of [USER_A, USER_B]) {
      await raw(`DELETE FROM users WHERE id = $1`, [id])
      await raw(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)`,
        [id, `assistant-route-${id.slice(-4)}@example.com`])
    }
  })

  beforeEach(async () => {
    const { _resetRateLimitL1, _awaitRateLimitFlushes } = await import('@/lib/rate-limit')
    // A count still being written by the previous test would land after the delete.
    await _awaitRateLimitFlushes()
    _resetRateLimitL1()
    await raw(`DELETE FROM rate_limits WHERE key LIKE 'assistant-key-%'`)
    await raw(`DELETE FROM assistant_keys WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await raw(`UPDATE users SET is_active = true, sign_ins_valid_from = NULL WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    signIn(USER_A)
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (canRun) await raw(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B]])
  })

  it('returns the key once, stores only its hash, and lists it without either', async () => {
    const res = await post({ name: '  Desk  ', areas: ['body', 'food'] })
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const made = await res.json()
    expect(made.key).toMatch(/^tai_ro_[A-Za-z0-9_-]{43}$/)
    expect(made).toMatchObject({ name: 'Desk', last4: made.key.slice(-4), areas: ['body', 'food'], status: 'active' })
    const { rows: [row] } = await raw(`SELECT * FROM assistant_keys WHERE id = $1`, [made.id])
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain(made.key)
    const got = await list.GET(new NextRequest('http://localhost/api/assistant-keys'))
    expect(got.headers.get('Cache-Control')).toBe('private, no-store')
    const text = await got.text()
    expect(text).toContain(made.id)
    for (const secret of [made.key, row.key_hash, USER_A]) expect(text).not.toContain(secret)
  })

  it('refuses without a sign-in', async () => {
    session.current = null
    expect((await post({ name: 'x', areas: ['body'] })).status).toBe(401)
    expect((await list.GET(new NextRequest('http://localhost/api/assistant-keys'))).status).toBe(401)
    expect((await revoke(USER_A)).status).toBe(401)
  })

  it('a key is not a sign-in: the app’s bearer check refuses it', async () => {
    // CI has no secret, and the bearer check reads one before it refuses anything.
    vi.stubEnv('AUTH_SECRET', 'test-secret-5019-'.padEnd(40, 'x'))
    const { key } = await (await post({ name: 'x', areas: ['body'] })).json()
    const { bearerSession } = await import('@/lib/auth/bearer-session')
    const repo = await (await import('@/lib/data')).getRepository()
    expect(await bearerSession(new Headers({ authorization: `Bearer ${key}` }), id => repo.getUserById(id))).toBeNull()
  })

  it('makes a totals-only key, and never one that is also anything else (#5287)', async () => {
    const res = await post({ name: 'Totals', areas: ['food_totals'] })
    expect(res.status).toBe(201)
    expect((await res.json()).areas).toEqual(['food_totals'])
    for (const areas of [['food_totals', 'food'], ['food', 'food_totals'], ['food_totals', 'food_totals']]) {
      expect((await post({ name: 'x', areas })).status, JSON.stringify(areas)).toBe(400)
    }
  })

  it('answers 400, not 500, to a bad name, area or expiry', async () => {
    const bad = [
      { name: '', areas: ['body'] },
      { name: 'a'.repeat(81), areas: ['body'] },
      { name: 'nul\u0000', areas: ['body'] },
      { name: 'x', areas: [] },
      { name: 'x', areas: ['everything'] },
      { name: 'x', areas: ['body'], expiresAt: new Date(Date.now() - 1000).toISOString() },
      { name: 'x', areas: ['body'], expiresAt: 'soon' },
      { name: 'x', areas: ['body'], userId: USER_B },
    ]
    for (const body of bad) expect((await post(body)).status, JSON.stringify(body)).toBe(400)
    expect(await listKeys()).toEqual([])
    const future = new Date(Date.now() + 86_400_000).toISOString()
    expect((await (await post({ name: 'x', areas: ['body'], expiresAt: future })).json()).expiresAt).toBe(future)
  })

  it('allows five live keys and ten creates an hour', async () => {
    for (let i = 0; i < 5; i++) expect((await post({ name: `k${i}`, areas: ['body'] })).status).toBe(201)
    const sixth = await post({ name: 'six', areas: ['body'] })
    expect(sixth.status).toBe(409)
    for (let i = 0; i < 4; i++) await post({ name: 'again', areas: ['body'] })
    expect((await post({ name: 'eleventh', areas: ['body'] })).status).toBe(429)
  })

  it('lists and revokes only the caller’s own keys', async () => {
    const mine = await (await post({ name: 'mine', areas: ['body'] })).json()
    signIn(USER_B)
    expect(await listKeys()).toEqual([])
    expect((await revoke(mine.id)).status).toBe(404)
    signIn(USER_A)
    expect((await revoke('not-a-uuid')).status).toBe(400)
    expect((await revoke(mine.id)).status).toBe(200)
    expect((await revoke(mine.id)).status).toBe(404)
    expect(await listKeys()).toMatchObject([{ id: mine.id, status: 'revoked' }])
  })

  it('lists a key that ended within 30 days and not one that ended before', async () => {
    const recent = await (await post({ name: 'recent', areas: ['body'] })).json()
    const old = await (await post({ name: 'old', areas: ['body'] })).json()
    await raw(`UPDATE assistant_keys SET revoked_at = now() - interval '29 days' WHERE id = $1`, [recent.id])
    await raw(`UPDATE assistant_keys SET revoked_at = now() - interval '31 days' WHERE id = $1`, [old.id])
    expect((await listKeys()).map(k => k.name)).toEqual(['recent'])
  })

  it('does not make a key for a sign-in the account has since cut off', async () => {
    const before = Math.floor(Date.now() / 1000) - 100
    await raw(`UPDATE users SET sign_ins_valid_from = now() - interval '50 seconds' WHERE id = $1`, [USER_A])
    signIn(USER_A, before)
    expect((await post({ name: 'late', areas: ['body'] })).status).toBe(401)
    signIn(USER_A)
    expect((await post({ name: 'ok', areas: ['body'] })).status).toBe(201)
  })

  it('holds the live-key limit against six creates at once', async () => {
    const repo = await (await import('@/lib/data')).getRepository()
    const { hashAssistantKey, newAssistantKey } = await import('@/lib/auth/assistant-key-hash')
    const make = (userId: string) => {
      const key = newAssistantKey()
      return repo.createAssistantKey({ userId, name: 'race', areas: ['body'], keyHash: hashAssistantKey(key)!, last4: key.slice(-4) })
    }
    for (let i = 0; i < 4; i++) await make(USER_A)
    // Six connections already open, so the six creates truly run side by side.
    await Promise.all(Array.from({ length: 6 }, () => raw('SELECT pg_sleep(0.05)')))
    // Half spell the id in upper case: the same account, so the same lock.
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => make(i % 2 ? USER_A.toUpperCase() : USER_A)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  })
})
