// #4603 item 1: `credentialsProvider.authorize` counted password attempts per email alone, so anyone who knew an
// address could use up its 20 attempts and lock the owner out. The count is now per email and network address.
import { describe, it, expect, vi, beforeEach } from 'vitest'

// A limiter with the real semantics (count per key, refuse at the limit), so the test sees real lockouts.
const counts = new Map<string, number>()
const rateLimit = vi.fn((key: string, limit: number) => {
  const n = counts.get(key) ?? 0
  if (n >= limit) return false
  counts.set(key, n + 1)
  return true
})
const getUserByEmail = vi.fn(async () => null)
let capturedAuthorize: ((c: unknown, r: Request) => Promise<unknown>) | undefined

vi.mock('@/lib/rate-limit', () => ({ rateLimit }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: vi.fn(async () => ({ getUserByEmail })) }))
vi.mock('next-auth/providers/google', () => ({ default: vi.fn(() => ({ id: 'google' })) }))
vi.mock('next-auth/providers/credentials', () => ({
  default: vi.fn((config: { authorize: (c: unknown, r: Request) => Promise<unknown> }) => {
    capturedAuthorize = config.authorize
    return { id: 'credentials', ...config }
  }),
}))
vi.mock('next-auth', () => ({
  default: vi.fn(() => ({ handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() })),
}))

const from = (ip: string) => ({ 'x-forwarded-for': `10.0.0.1, ${ip}` })
async function attempt(ip: string, email = 'owner@example.com') {
  await import('@/auth')
  return capturedAuthorize!({ email, password: 'pw' }, new Request('http://x', { headers: from(ip) }))
}
/** True when the attempt got past every limiter and reached the user lookup. */
async function reachesLookup(ip: string, email?: string) {
  getUserByEmail.mockClear()
  await attempt(ip, email)
  return getUserByEmail.mock.calls.length === 1
}

describe('password sign-in lockout (#4603)', () => {
  beforeEach(() => { counts.clear(); rateLimit.mockClear(); getUserByEmail.mockClear() })

  it('a stranger who uses up their own attempts does not lock the owner out', async () => {
    for (let i = 0; i < 40; i++) await attempt('203.0.113.50')
    expect(await reachesLookup('203.0.113.50'), 'the stranger is stopped').toBe(false)
    expect(await reachesLookup('198.51.100.7'), 'the owner, from another address, still gets in').toBe(true)
  })

  it('many addresses guessing one email are stopped by the per-email ceiling', async () => {
    for (let n = 1; n <= 8; n++) for (let i = 0; i < 20; i++) await attempt(`192.0.2.${n}`)
    expect(await reachesLookup('192.0.2.200')).toBe(false)
  })

  it('one address cannot reach the per-email ceiling alone', async () => {
    for (let i = 0; i < 200; i++) await attempt('203.0.113.50')
    expect((counts.get('login:owner@example.com') ?? 0)).toBeLessThanOrEqual(20)
  })
})
