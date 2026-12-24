// #5038, against a real Postgres: switching an account off removes its address's invite, so the
// invite cannot switch it back on.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { randomBytes } from 'crypto'

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; isAdmin?: boolean } } }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => session.current) }))
vi.mock('@/lib/rate-limit', async (original) => ({ ...await original<typeof import('@/lib/rate-limit')>(), rateLimit: () => true }))
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }))

const canRun = !!process.env.DATABASE_URL
const ADMIN = '00000000-0000-4000-8000-000000503801'
const ME = '00000000-0000-4000-8000-000000503802'
const OTHER = '00000000-0000-4000-8000-000000503803'
const IDS = [ADMIN, ME, OTHER]
const MY_EMAIL = 'switch-me-5038@gmail.com'
const OTHER_EMAIL = 'switch-other-5038@gmail.com'
const FAIL = 'test_5038_refuse_cutoff'
type Kind = 'google' | 'apple' | 'password'

describe.skipIf(!canRun)('#5038 — switching an account off removes its invite', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let mobile: typeof import('@/lib/auth/mobile/session')
  const raw = (q: string, p: unknown[] = []) => pool.query(q, p)

  const active = async (id = ME) => (await raw('SELECT is_active FROM users WHERE id = $1', [id])).rows[0].is_active as boolean
  const invites = async () => (await raw(
    `SELECT email FROM invited_emails WHERE lower(trim(email)) LIKE '%-5038@gmail.com' ORDER BY email`)).rows.map(r => r.email)
  const liveKeys = async () => (await raw(
    'SELECT count(*)::int AS n FROM assistant_keys WHERE user_id = $1 AND revoked_at IS NULL', [ME])).rows[0].n

  async function patch(userId: string, action: 'activate' | 'deactivate') {
    session.current = { user: { id: ADMIN, isAdmin: true } }
    const { PATCH } = await import('@/app/api/admin/users/route')
    return PATCH(new Request('http://localhost/api/admin/users', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, action }),
    }) as never)
  }

  /** An account that is on, with the sign-in method it was created with. */
  async function account(kind: Kind) {
    await raw(
      `INSERT INTO users (id, email, password_hash, oauth_sub, timezone, is_active)
       VALUES ($1, $2, $3, $4, 'Australia/Brisbane', true)`,
      [ME, MY_EMAIL, kind === 'password' ? 'x' : null, kind === 'google' ? 'google-5038' : null])
    if (kind !== 'password') {
      await raw('INSERT INTO auth_identities (user_id, provider, subject, email) VALUES ($1, $2, $3, $4)',
        [ME, kind, `${kind}-5038`, MY_EMAIL])
    }
  }

  async function googleSignIn(sub = 'google-5038') {
    const { authorizeSignIn } = await import('@/lib/auth/sign-in')
    return authorizeSignIn({
      user: { id: sub, email: MY_EMAIL, name: 'Sam' } as never,
      account: { provider: 'google', providerAccountId: sub, type: 'oidc' } as never,
      profile: { sub, email_verified: true } as never,
    })
  }

  const dropFailure = async () => {
    await raw(`DROP TRIGGER IF EXISTS ${FAIL} ON users`)
    await raw(`DROP FUNCTION IF EXISTS ${FAIL}()`)
  }
  const clean = async () => {
    await dropFailure()
    await raw(`DELETE FROM users WHERE id = ANY($1::uuid[]) OR lower(email) LIKE '%-5038@gmail.com'`, [IDS])
    await raw(`DELETE FROM invited_emails WHERE lower(email) LIKE '%-5038@gmail.com'`)
  }

  beforeAll(async () => {
    vi.stubEnv('AUTH_SECRET', randomBytes(32).toString('hex'))
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    mobile = await import('@/lib/auth/mobile/session')
  })
  beforeEach(async () => {
    await clean()
    await raw(
      `INSERT INTO users (id, email, timezone, is_admin, is_active) VALUES
         ($1, 'switch-admin-5038@gmail.com', 'Australia/Brisbane', true, true),
         ($2, $3, 'Australia/Brisbane', false, true)`, [ADMIN, OTHER, OTHER_EMAIL])
  })
  afterAll(async () => { if (canRun) await clean(); vi.unstubAllEnvs() })

  for (const kind of ['google', 'apple', 'password'] as const) {
    it(`removes the invite of a ${kind} account and nobody else's`, async () => {
      await account(kind)
      await raw('INSERT INTO invited_emails (email) VALUES ($1), ($2)', ['Switch-Me-5038@Gmail.com', OTHER_EMAIL])

      expect((await patch(ME, 'deactivate')).status).toBe(200)

      expect(await invites()).toEqual([OTHER_EMAIL])
      expect(await active()).toBe(false)
      expect(await active(OTHER)).toBe(true)
    })
  }

  // The invite was read while it existed and the switch-off committed before the sign-in wrote:
  // each writer is handed the stale "activate" verdict.
  it('a Google link holding the verdict from before the switch-off leaves the account off', async () => {
    await account('apple')
    await repo.addInvite(MY_EMAIL)
    await patch(ME, 'deactivate')

    expect(await repo.linkOAuthAccount(ME, 'google-5038', { activate: true })).toBe(true)

    expect(await active()).toBe(false)
  })

  it('a Google upsert holding the verdict from before the switch-off leaves the account off', async () => {
    await account('password')
    await repo.addInvite(MY_EMAIL)
    await patch(ME, 'deactivate')

    const user = await repo.upsertUser({ oauthSub: 'google-5038', email: MY_EMAIL, timezone: 'Australia/Brisbane' }, true)

    expect(user.isActive).toBe(false)
    expect(await active()).toBe(false)
  })

  it('an Apple link holding the verdict from before the switch-off leaves the account off', async () => {
    await account('password')
    await repo.addInvite(MY_EMAIL)
    await patch(ME, 'deactivate')

    const user = await repo.createProviderUser('apple', 'apple-5038', MY_EMAIL, 'Sam', { activate: true })

    expect(user.isActive).toBe(false)
    expect(await active()).toBe(false)
  })

  for (const kind of ['apple', 'password'] as const) {
    it(`a ${kind} account linking Google after the switch-off stays off`, async () => {
      await account(kind)
      await repo.addInvite(MY_EMAIL)
      await patch(ME, 'deactivate')

      expect(await googleSignIn()).toBe('/pending')

      expect(await active()).toBe(false)
    })
  }

  it('a sign-in racing the switch-off ends off, whichever commits first', async () => {
    const writers = [
      { kind: 'apple', link: () => repo.linkOAuthAccount(ME, 'google-5038', { activate: true }) },
      { kind: 'password', link: () => repo.upsertUser({ oauthSub: 'google-5038', email: MY_EMAIL, timezone: 'Australia/Brisbane' }, true) },
      { kind: 'password', link: () => repo.createProviderUser('apple', 'apple-5038', MY_EMAIL, 'Sam', { activate: true }) },
    ] as const
    for (const { kind, link } of writers) {
      for (let i = 0; i < 12; i++) {
        await raw('DELETE FROM users WHERE id = $1', [ME])
        await account(kind)
        // Every round starts with the account on, so whichever commits first the switch-off is a
        // real one.
        await repo.addInvite(MY_EMAIL)
        const signIn = () => link().catch((e: Error) => { if (e.name !== 'IdentityConflict') throw e })
        const off = () => patch(ME, 'deactivate')
        const [a, b] = i % 2 ? [signIn, off] : [off, signIn]
        await Promise.all([a(), b()])
        expect(await active()).toBe(false)
        expect(await invites()).toEqual([])
      }
    }
  })

  it('an invite that switches the account on first is ended by the switch-off after it', async () => {
    await account('password')
    await raw('UPDATE users SET is_active = false WHERE id = $1', [ME])
    await repo.addInvite(MY_EMAIL)
    expect(await googleSignIn()).toBe(true)
    expect(await active()).toBe(true)

    await patch(ME, 'deactivate')

    expect(await active()).toBe(false)
    expect(await invites()).toEqual([])
    expect(await googleSignIn()).toBe('/pending')
  })

  it('an invite sent after the switch-off switches the account on and brings nothing back', async () => {
    await account('password')
    const phone = await mobile.issueNativeSession((await repo.getUserById(ME))!)
    await raw(
      `INSERT INTO assistant_keys (user_id, name, key_hash, last4, areas)
       VALUES ($1, 'Desk assistant', $2, 'abcd', ARRAY['training'])`, [ME, randomBytes(32).toString('hex')])
    // Ending the sign-ins fails: the account goes off with its key and family still unrevoked.
    await raw(`CREATE FUNCTION ${FAIL}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.id = '${ME}' AND NEW.sign_ins_valid_from IS DISTINCT FROM OLD.sign_ins_valid_from THEN
          RAISE EXCEPTION 'refused by test';
        END IF;
        RETURN NEW;
      END $$`)
    await raw(`CREATE TRIGGER ${FAIL} BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION ${FAIL}()`)
    await repo.addInvite(MY_EMAIL)

    expect((await patch(ME, 'deactivate')).status).toBe(424)
    expect(await active()).toBe(false)
    expect(await invites()).toEqual([])
    expect(await liveKeys()).toBe(1)

    await dropFailure()
    await repo.addInvite(MY_EMAIL)
    expect(await googleSignIn()).toBe(true)

    expect(await active()).toBe(true)
    expect(await liveKeys()).toBe(0)
    expect((await mobile.rotateNativeSession(phone.refreshToken)).ok).toBe(false)
  })

  const everythingButInvites = async () => ({
    users: (await raw('SELECT * FROM users WHERE id = ANY($1::uuid[]) ORDER BY id', [IDS])).rows,
    keys: (await raw('SELECT * FROM assistant_keys WHERE user_id = $1 ORDER BY id', [ME])).rows,
  })

  it('#5129: deactivate on an account that is already off removes its invite and changes nothing else', async () => {
    await account('password')
    await raw('UPDATE users SET is_active = false WHERE id = $1', [ME])
    await raw(
      `INSERT INTO assistant_keys (user_id, name, key_hash, last4, areas)
       VALUES ($1, 'Desk assistant', $2, 'abcd', ARRAY['training'])`, [ME, randomBytes(32).toString('hex')])
    await raw('INSERT INTO invited_emails (email) VALUES ($1), ($2)', ['Switch-Me-5038@Gmail.com', OTHER_EMAIL])
    const before = await everythingButInvites()

    const res = await patch(ME, 'deactivate')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(await invites()).toEqual([OTHER_EMAIL])
    expect(await everythingButInvites()).toEqual(before)
  })

  it('#5129: deactivate on an account that is off and has no invite answers the same and changes nothing', async () => {
    await account('password')
    await raw('UPDATE users SET is_active = false WHERE id = $1', [ME])
    await repo.addInvite(OTHER_EMAIL)
    const before = await everythingButInvites()

    const res = await patch(ME, 'deactivate')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(await invites()).toEqual([OTHER_EMAIL])
    expect(await everythingButInvites()).toEqual(before)
  })

  it('#5129: deactivate on an unknown account is not found and removes nothing', async () => {
    await repo.addInvite(OTHER_EMAIL)
    expect((await patch(ME, 'deactivate')).status).toBe(404)
    expect(await invites()).toEqual([OTHER_EMAIL])
  })

  it('#5129: activate on an account that is already on changes nothing, its invite included', async () => {
    await account('password')
    await repo.addInvite(MY_EMAIL)
    const before = await everythingButInvites()

    expect((await patch(ME, 'activate')).status).toBe(200)

    expect(await invites()).toEqual([MY_EMAIL])
    expect(await everythingButInvites()).toEqual(before)
  })

  it('keeps the invite when the account was not switched off', async () => {
    await repo.addInvite(OTHER_EMAIL)
    await patch(OTHER, 'activate')
    expect(await invites()).toEqual([OTHER_EMAIL])
  })
})
