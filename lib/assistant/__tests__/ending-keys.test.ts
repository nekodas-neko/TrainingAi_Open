// #5019: a key ends whenever the account's other ways in are cut off. Each case goes through the
// real route or sign-in step, and the key is then presented to the connection itself.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { getRepository } from '@/lib/data'
import { hashPassword } from '@/lib/auth/password'
import { _resetRateLimitL1 } from '@/lib/rate-limit'
import { makeAccount, makeKey, post, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a8'
const ADMIN = '00000000-0000-4000-8000-0000000501b8'
const EMAIL = 'assistant-ending-0501a8@gmail.com'

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; isAdmin?: boolean }; signedInAt?: number } }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => session.current), signOut: vi.fn(async () => {}) }))

const status = async (key: string) => {
  _resetRateLimitL1()
  return (await post({ Authorization: `Bearer ${key}` }, { jsonrpc: '2.0', id: 1, method: 'ping' })).status
}
const adminPatch = async (action: 'activate' | 'deactivate') => {
  session.current = { user: { id: ADMIN, isAdmin: true } }
  const { PATCH } = await import('@/app/api/admin/users/route')
  return PATCH(new NextRequest('http://localhost/api/admin/users', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: USER, action }),
  }))
}
const googleSignIn = async (sub: string) => {
  const { authorizeSignIn } = await import('@/lib/auth/sign-in')
  return authorizeSignIn({
    user: { id: sub, email: EMAIL, name: 'Zelda Q' } as never,
    account: { provider: 'google', providerAccountId: sub, type: 'oidc' },
    profile: { email_verified: true, sub } as never,
  })
}

describe.skipIf(!canRun)('when an assistant key ends', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(ADMIN)
    await raw(`UPDATE users SET is_admin = true WHERE id = $1`, [ADMIN])
  })

  beforeEach(async () => {
    await raw(`DELETE FROM rate_limits WHERE key = $1`, [`pw-change:${USER}`])
    await raw(`DELETE FROM users WHERE email = $1`, [EMAIL])
    await makeAccount(USER)
    await raw(`UPDATE users SET email = $2, password_hash = $3 WHERE id = $1`, [USER, EMAIL, await hashPassword('old-password-5019')])
    key = (await makeKey(USER)).key
    expect(await status(key)).toBe(200)
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = ANY($1) OR email = $2`, [[USER, ADMIN], EMAIL]) })

  it('a password change ends it', async () => {
    session.current = { user: { id: USER }, signedInAt: Math.floor(Date.now() / 1000) }
    const { PATCH } = await import('@/app/api/user/password/route')
    const res = await PATCH(new NextRequest('http://localhost/api/user/password', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'old-password-5019', newPassword: 'new-password-5019' }),
    }))
    expect(res.status).toBe(200)
    expect(await status(key)).toBe(401)
  })

  it('a Google sign-in taking over the password account ends it', async () => {
    expect(await googleSignIn('google-sub-5019')).toBe(true)
    expect(await status(key)).toBe(401)
  })

  it('a link that keeps the password, another method being linked already, keeps it', async () => {
    await raw(`INSERT INTO auth_identities (user_id, provider, subject) VALUES ($1, 'apple', 'apple-sub-5019')`, [USER])
    expect(await googleSignIn('google-sub-5019k')).toBe(true)
    expect(await status(key)).toBe(200)
  })

  it('the same takeover met as an address collision ends it', async () => {
    const repo = await getRepository()
    const user = await repo.upsertUser({ email: EMAIL, oauthSub: 'google-sub-5019u', timezone: 'Australia/Brisbane' }, true)
    expect(user.id).toBe(USER)
    expect(await status(key)).toBe(401)
  })

  it('another provider taking over an inactive password account ends it', async () => {
    await raw(`UPDATE users SET is_active = false WHERE id = $1`, [USER])
    const repo = await getRepository()
    await repo.createProviderUser('apple', 'apple-sub-5019t', EMAIL, undefined, { activate: true })
    expect(await status(key)).toBe(401)
  })

  it('an administrator switching the account off ends it, and switching it on restores nothing', async () => {
    expect((await adminPatch('deactivate')).status).toBe(200)
    expect(await status(key)).toBe(401)
    expect((await adminPatch('activate')).status).toBe(200)
    expect(await status(key)).toBe(401)
    expect((await raw(`SELECT revoked_at FROM assistant_keys WHERE user_id = $1`, [USER])).rows[0].revoked_at).not.toBeNull()
  })

  it('switching on an account whose keys were not ended when it went off ends them', async () => {
    await raw(`UPDATE users SET is_active = false WHERE id = $1`, [USER])
    expect((await adminPatch('activate')).status).toBe(200)
    expect(await status(key)).toBe(401)
  })

  it('an ordinary web sign-out does not end it', async () => {
    session.current = { user: { id: USER } }
    const { signOut } = await import('@/app/actions')
    await signOut()
    expect((await raw(`SELECT sign_ins_valid_from FROM users WHERE id = $1`, [USER])).rows[0].sign_ins_valid_from).not.toBeNull()
    expect(await status(key)).toBe(200)
  })
})
