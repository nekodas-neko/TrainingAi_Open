/**
 * #5232: a fault behind a bearer request (the phone app) was stored with no person, so the
 * owner-scoped production read never showed it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { encode } from 'next-auth/jwt'
import { NATIVE_SESSION_SALT } from '@/lib/auth/session'

vi.mock('@sentry/nextjs', () => ({ captureRequestError: () => {} }))

const DATABASE_URL = process.env.DATABASE_URL
const canRun = !!DATABASE_URL && !/railway|rlwy\.net/i.test(DATABASE_URL)
const SECRET = 'test-secret-for-bearer-attribution-0123456789abcdef'
const USER_ID = randomUUID()
const PATH = `/api/bearer-5232-${USER_ID}`

describe.skipIf(!canRun)('onRequestError with a bearer token (#5232)', () => {
  let query: (sql: string, params?: unknown[]) => Promise<{ rows: { user_id: string | null }[] }>

  const bearer = async (secret = SECRET, claims: Record<string, unknown> = { userId: USER_ID, nativeTokenId: randomUUID() }) =>
    `Bearer ${await encode({ token: claims, secret, salt: NATIVE_SESSION_SALT, maxAge: 3600 })}`

  /** Fails a request at its own path and returns the user ids stored for it. */
  async function storedFor(label: string, authorization: string): Promise<(string | null)[]> {
    const { onRequestError } = await import('@/instrumentation')
    const path = `${PATH}/${label}`
    await onRequestError(new Error(`boom ${label}`), { path, method: 'GET', headers: { authorization } })
    const { rows } = await query('SELECT user_id FROM error_events WHERE url = $1', [`GET ${path}`])
    return rows.map(r => r.user_id)
  }

  beforeAll(async () => {
    vi.stubEnv('AUTH_SECRET', SECRET)
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const { getPool } = await import('@/lib/data/postgres/client')
    query = (sql, params) => getPool().query(sql, params)
    await query('INSERT INTO users (id, email, name) VALUES ($1, $2, $3)', [USER_ID, `bearer-5232-${USER_ID}@example.test`, 'Test Person'])
  })

  afterAll(async () => {
    await query('DELETE FROM error_events WHERE url LIKE $1', [`GET ${PATH}%`])
    await query('DELETE FROM users WHERE id = $1', [USER_ID])
    vi.unstubAllEnvs()
  })

  beforeEach(async () => { (await import('../request-error')).resetRequestErrorDedupe() })

  it('stores the person behind a genuine token', async () => {
    expect(await storedFor('genuine', await bearer())).toEqual([USER_ID])
  })

  it('stores a row with nobody for a forged, expired or malformed token, without throwing', async () => {
    const forged = await bearer('another-secret-entirely-9876543210abcdefghij')
    const expired = `Bearer ${await encode({ token: { userId: USER_ID, nativeTokenId: randomUUID() }, secret: SECRET, salt: NATIVE_SESSION_SALT, maxAge: -3600 })}`
    for (const [label, header] of [
      ['forged', forged],
      ['expired', expired],
      ['garbage', 'Bearer not-a-token'],
      ['bare', 'Bearer'],
      ['basic', 'Basic abc'],
      ['notauuid', await bearer(SECRET, { userId: 'someone', nativeTokenId: randomUUID() })],
    ]) {
      expect(await storedFor(label, header), label).toEqual([null])
    }
  })

  it('reads userId from the session cookie too, ahead of sub', async () => {
    const { userIdFromSessionCookie } = await import('../request-error')
    const salt = 'authjs.session-token'
    const token = await encode({ token: { userId: USER_ID, sub: randomUUID() }, secret: SECRET, salt, maxAge: 3600 })
    expect(await userIdFromSessionCookie(`${salt}=${token}`)).toBe(USER_ID)
  })
})
