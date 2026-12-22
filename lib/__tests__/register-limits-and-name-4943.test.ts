// #4943 items 1 and 6. The register route let an address be probed 5 times per 15 minutes and spread across
// addresses (no per-email count), and passed `name` to createEmailUser without cleaning it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { counts, rateLimit, createEmailUser, getUserByEmail } = vi.hoisted(() => {
  const counts = new Map<string, number>()
  return {
    counts,
    rateLimit: vi.fn((key: string, limit: number, _windowMs: number) => {
      const n = counts.get(key) ?? 0
      if (n >= limit) return false
      counts.set(key, n + 1)
      return true
    }),
    createEmailUser: vi.fn(async (..._args: unknown[]) => ({ id: 'u-new' })),
    getUserByEmail: vi.fn(async (_email: string) => null as unknown),
  }
})

vi.mock('@/lib/data', () => ({ getRepository: async () => ({ createEmailUser, getUserByEmail }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit }))

import { POST } from '@/app/api/auth/register/route'

beforeEach(() => { counts.clear(); rateLimit.mockClear(); createEmailUser.mockClear(); getUserByEmail.mockReset(); getUserByEmail.mockResolvedValue(null) })

function req(body: object, ip = '203.0.113.5') {
  return new Request('http://localhost/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.1, ${ip}` },
    body: JSON.stringify(body),
  }) as never
}
const good = (over: object = {}) => ({ email: 'sam@example.com', password: 'longenough1', ...over })

describe('register: the "email is taken" answer is rationed (#4943 item 1)', () => {
  it('allows 3 tries an hour per client address, then 429', async () => {
    getUserByEmail.mockResolvedValue({ id: 'u-existing' })
    for (let i = 0; i < 3; i++) expect((await POST(req(good({ email: `a${i}@example.com` })))).status).toBe(409)
    expect((await POST(req(good({ email: 'a9@example.com' })))).status).toBe(429)
    const [, limit, windowMs] = rateLimit.mock.calls.find(c => String(c[0]).startsWith('register:'))!
    expect([limit, windowMs]).toEqual([3, 60 * 60 * 1000])
  })

  it('allows 3 tries an hour per email, however many addresses ask', async () => {
    getUserByEmail.mockResolvedValue({ id: 'u-existing' })
    for (let i = 0; i < 3; i++) expect((await POST(req(good(), `198.51.100.${i + 1}`))).status).toBe(409)
    expect((await POST(req(good(), '198.51.100.99'))).status).toBe(429)
    expect(getUserByEmail).toHaveBeenCalledTimes(3)
  })

  it('keeps the answer text', async () => {
    getUserByEmail.mockResolvedValue({ id: 'u-existing' })
    const res = await POST(req(good()))
    expect((await res.json()).error).toBe('An account with this email already exists.')
  })
})

describe('register: the name is cleaned like every other name (#4943 item 6)', () => {
  it.each([
    ['zero-width spaces', '\u200B\u200B'],
    ['a Hangul filler', '\u3164'],
    ['a Braille blank', '\u2800'],
    ['spaces and a newline', '  \n '],
  ])('refuses a name of only %s with a 400 and creates nothing', async (_label, name) => {
    const res = await POST(req(good({ name })))
    expect(res.status).toBe(400)
    expect(createEmailUser).not.toHaveBeenCalled()
  })

  it('folds control characters and whitespace runs before storing', async () => {
    const res = await POST(req(good({ name: '  Sam\u0000\t  Q\u200Bia\n' })))
    expect(res.status).toBe(200)
    expect(createEmailUser.mock.calls[0][2]).toBe('Sam Qia')
  })

  it('keeps a plain name and still accepts a blank field', async () => {
    await POST(req(good({ name: 'Ana' })))
    expect(createEmailUser.mock.calls[0][2]).toBe('Ana')
    await POST(req(good({ email: 'b@example.com', name: '' })))
    expect(createEmailUser.mock.calls[1][2]).toBe('')
  })
})
