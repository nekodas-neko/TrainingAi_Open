// #4991: every GET through `withNoStore` counts against one per-account read limit.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { encode } from 'next-auth/jwt'
import { NATIVE_SESSION_SALT } from '@/lib/auth/session'
import { _resetRateLimitL1, _pendingIncrementKeys } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { READ_LIMIT_PER_MINUTE } from '@/lib/api/read-limit'

const SECRET = 'made-up-test-secret-that-is-long-enough-0000'
const saved = process.env.AUTH_SECRET
const tokens: Record<string, { bearer: string; cookie: string }> = {}

beforeAll(async () => {
  process.env.AUTH_SECRET = SECRET
  for (const userId of ['made-up-a', 'made-up-b']) {
    tokens[userId] = {
      bearer: await encode({ token: { userId, nativeTokenId: 'x' }, secret: SECRET, salt: NATIVE_SESSION_SALT }),
      cookie: await encode({ token: { userId }, secret: SECRET, salt: 'authjs.session-token' }),
    }
  }
})
afterAll(() => { process.env.AUTH_SECRET = saved })
beforeEach(() => { _resetRateLimitL1(); vi.useRealTimers() })

const bearer = (user: string) => new Request('http://localhost/api/x', { headers: { authorization: `Bearer ${tokens[user].bearer}` } })
const cookie = (user: string) => new Request('http://localhost/api/x', { headers: { cookie: `authjs.session-token=${tokens[user].cookie}` } })

let status = 200
const handler = vi.fn(async (_req?: Request) => new Response('{}', { status }))
const GET = withNoStore(handler)

/** Uses up `n` of the account's minute. */
async function read(n: number, req: () => Request) {
  for (let i = 0; i < n; i++) await GET(req())
}

describe('the per-account read limit (#4991)', () => {
  beforeEach(() => { status = 200; handler.mockClear() })

  it('answers the existing 429 shape with Retry-After, without running the handler, past the limit', async () => {
    await read(READ_LIMIT_PER_MINUTE, () => bearer('made-up-a'))
    handler.mockClear()
    const res = await GET(bearer('made-up-a'))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'Too many requests' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(60)
    expect(handler).not.toHaveBeenCalled()
  })

  it('counts HEAD, which Next answers by running the GET handler, and refuses it past the limit', async () => {
    const head = () => new Request('http://localhost/api/x', { method: 'HEAD', headers: bearer('made-up-a').headers })
    await read(READ_LIMIT_PER_MINUTE, head)
    handler.mockClear()
    expect((await GET(head())).status).toBe(429)
    expect((await GET(bearer('made-up-a'))).status).toBe(429)
    expect(handler).not.toHaveBeenCalled()
  })

  it('counts a browser cookie and the phone token as the same account, and no other', async () => {
    await read(READ_LIMIT_PER_MINUTE - 1, () => bearer('made-up-a'))
    expect((await GET(cookie('made-up-a'))).status).toBe(200)
    expect((await GET(cookie('made-up-a'))).status).toBe(429)
    expect((await GET(bearer('made-up-b'))).status).toBe(200)
  })

  it('does not spend the account\'s reads on an answer of 401', async () => {
    status = 401
    await read(20, () => bearer('made-up-a'))
    status = 200
    await read(READ_LIMIT_PER_MINUTE, () => bearer('made-up-a'))
    expect(handler).toHaveBeenCalledTimes(READ_LIMIT_PER_MINUTE + 20)
  })

  const at = (path: string) => new Request(`http://localhost${path}`, { headers: bearer('made-up-a').headers })

  it.each(['/api/version', '/api/status', '/api/oura/webhook', '/api/oura/connect', '/api/oura/callback'])(
    'does not count or refuse %s, which answers without a sign-in', async path => {
      await read(READ_LIMIT_PER_MINUTE - 1, () => bearer('made-up-a'))
      await read(5, () => at(path))
      expect((await GET(bearer('made-up-a'))).status).toBe(200)
      expect((await GET(at(path))).status).toBe(200)
    })

  it('does not spend the account\'s reads on the month refusal that comes before the sign-in check', async () => {
    status = 400
    await read(20, () => at('/api/calendar-data?year=abc'))
    status = 200
    handler.mockClear()
    await read(READ_LIMIT_PER_MINUTE, () => bearer('made-up-a'))
    expect(handler).toHaveBeenCalledTimes(READ_LIMIT_PER_MINUTE)
  })

  it('leaves writes and requests with no sign-in alone, and writes nothing to the shared store', async () => {
    await read(READ_LIMIT_PER_MINUTE, () => bearer('made-up-a'))
    const post = new Request('http://localhost/api/x', { method: 'POST', headers: bearer('made-up-a').headers })
    expect((await GET(post)).status).toBe(200)
    expect((await GET(new Request('http://localhost/api/x'))).status).toBe(200)
    expect((await GET()).status).toBe(200)
    expect(_pendingIncrementKeys()).toEqual([])
  })
})
