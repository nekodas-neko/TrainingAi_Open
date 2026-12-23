// #4990 part 2, against a real Postgres: switching an account off ends its sign-ins for good.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { randomBytes } from 'crypto'

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; isAdmin?: boolean } } }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => session.current) }))

// This file makes more admin PATCHes in a minute than the route allows one person.
vi.mock('@/lib/rate-limit', async (original) => ({ ...await original<typeof import('@/lib/rate-limit')>(), rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL
const ADMIN = '00000000-0000-4000-8000-000000499001'
const ME = '00000000-0000-4000-8000-000000499002'
const OTHER = '00000000-0000-4000-8000-000000499003'
const IDS = [ADMIN, ME, OTHER]
const FAIL = 'test_4990_refuse_cutoff'

describe.skipIf(!canRun)('#4990 — switching an account off ends its sign-ins', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let mobile: typeof import('@/lib/auth/mobile/session')
  const raw = (q: string, p: unknown[] = []) => pool.query(q, p)

  const row = async (id: string) => (await raw(
    'SELECT is_active, sign_ins_valid_from, sessions_valid_from FROM users WHERE id = $1', [id])).rows[0]
  const live = async (id: string) => (await raw(
    'SELECT count(*)::int AS n FROM native_refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows[0].n
  const signIn = async (id: string) => mobile.issueNativeSession((await repo.getUserById(id))!)

  async function patch(userId: string, action: 'activate' | 'deactivate') {
    session.current = { user: { id: ADMIN, isAdmin: true } }
    const { PATCH } = await import('@/app/api/admin/users/route')
    return PATCH(new Request('http://localhost/api/admin/users', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, action }),
    }) as never)
  }

  /** What `auth()` says of a native access token. */
  async function bearer(accessToken: string) {
    const { bearerSession } = await import('@/lib/auth/bearer-session')
    const s = await bearerSession(new Headers({ authorization: `Bearer ${accessToken}` }), id => repo.getUserById(id))
    return s?.isActive === true
  }

  /** What `auth()` says of a web cookie stamped at its sign-in. */
  async function web(id: string, signedInAt: number) {
    const { refreshIsActiveClaim } = await import('@/lib/auth/is-active-refresh')
    const claim: import('@/lib/auth/is-active-refresh').IsActiveClaim = { userId: id, signedInAt }
    return (await refreshIsActiveClaim(claim, u => repo.getUserById(u))).isActive
  }

  const dropFailure = async () => {
    await raw(`DROP TRIGGER IF EXISTS ${FAIL} ON users`)
    await raw(`DROP FUNCTION IF EXISTS ${FAIL}()`)
  }
  const clean = async () => {
    await dropFailure()
    await raw('DELETE FROM users WHERE id = ANY($1::uuid[])', [IDS])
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
      `INSERT INTO users (id, email, password_hash, timezone, is_admin, is_active) VALUES
         ($1, 'switch-admin-4990@example.com', 'x', 'Australia/Brisbane', true,  true),
         ($2, 'switch-me-4990@example.com',    'x', 'Australia/Brisbane', false, true),
         ($3, 'switch-other-4990@example.com', 'x', 'Australia/Brisbane', false, true)`, IDS)
  })
  afterAll(async () => { if (canRun) await clean(); vi.unstubAllEnvs() })

  it('ends every native and web sign-in of that account and nobody else\'s, and leaves the data epoch alone', async () => {
    const phone = await signIn(ME)
    const tablet = await signIn(ME)
    const bystander = await signIn(OTHER)
    const webSince = await repo.signInStampFor(ME)

    expect((await patch(ME, 'deactivate')).status).toBe(200)

    expect(await live(ME)).toBe(0)
    expect(await live(OTHER)).toBe(1)
    expect((await row(ME)).sign_ins_valid_from).not.toBeNull()
    // The data epoch is what makes a phone wipe itself. It must not move.
    expect((await row(ME)).sessions_valid_from).toBeNull()
    expect((await row(OTHER)).sign_ins_valid_from).toBeNull()

    expect((await patch(ME, 'activate')).status).toBe(200)

    for (const s of [phone, tablet]) {
      expect(await bearer(s.accessToken)).toBe(false)
      expect(await mobile.rotateNativeSession(s.refreshToken)).toEqual({ ok: false, reason: 'invalid' })
    }
    expect(await web(ME, webSince)).toBe(false)
    expect(await bearer(bystander.accessToken)).toBe(true)

    // Signing in again works.
    const again = await signIn(ME)
    expect(await bearer(again.accessToken)).toBe(true)
    expect(await web(ME, await repo.signInStampFor(ME))).toBe(true)
    expect((await mobile.rotateNativeSession(again.refreshToken)).ok).toBe(true)
  })

  it('switching on an account that was switched off before this existed brings nothing back', async () => {
    const phone = await signIn(ME)
    const webSince = await repo.signInStampFor(ME)
    await raw('UPDATE users SET is_active = false WHERE id = $1', [ME])

    expect((await patch(ME, 'activate')).status).toBe(200)

    expect(await bearer(phone.accessToken)).toBe(false)
    expect(await mobile.rotateNativeSession(phone.refreshToken)).toEqual({ ok: false, reason: 'invalid' })
    expect(await web(ME, webSince)).toBe(false)
  })

  it('switching on an account that is already on ends nothing', async () => {
    const phone = await signIn(ME)
    expect((await patch(ME, 'activate')).status).toBe(200)
    expect(await bearer(phone.accessToken)).toBe(true)
    expect((await row(ME)).sign_ins_valid_from).toBeNull()
  })

  it('switching off an account that is already off answers ok and writes nothing to it', async () => {
    await raw('UPDATE users SET is_active = false WHERE id = $1', [ME])
    expect((await patch(ME, 'deactivate')).status).toBe(200)
    expect((await row(ME)).sign_ins_valid_from).toBeNull()
  })

  it('a sign-in that completes after the switch-off does not survive it', async () => {
    const user = (await repo.getUserById(ME))! // read while still on, as a sign-in in flight has
    await patch(ME, 'deactivate')
    const late = await mobile.issueNativeSession(user)
    const lateWeb = await repo.signInStampFor(ME)
    expect(await bearer(late.accessToken)).toBe(false)
    expect(await web(ME, lateWeb)).toBe(false)

    await patch(ME, 'activate')

    expect(await bearer(late.accessToken)).toBe(false)
    expect(await mobile.rotateNativeSession(late.refreshToken)).toEqual({ ok: false, reason: 'invalid' })
    expect(await web(ME, lateWeb)).toBe(false)
  })

  it('a refresh racing the switch-off is ended whichever side commits first', async () => {
    for (let i = 0; i < 12; i++) {
      await raw('UPDATE users SET is_active = true WHERE id = $1', [ME])
      const phone = await signIn(ME)
      const [rotation, off] = await Promise.all([
        mobile.rotateNativeSession(phone.refreshToken),
        patch(ME, 'deactivate'),
      ])
      expect(off.status).toBe(200)
      expect(await live(ME)).toBe(0)
      await raw('UPDATE users SET is_active = true WHERE id = $1', [ME])
      if (rotation.ok) {
        expect(await bearer(rotation.body.accessToken)).toBe(false)
        expect((await mobile.rotateNativeSession(rotation.body.refreshToken)).ok).toBe(false)
      }
    }
  })

  it('waits for a refresh that holds its family\'s lock, then ends the successor', async () => {
    const phone = await signIn(ME)
    const family = (await raw('SELECT family_id FROM native_refresh_tokens WHERE user_id = $1', [ME])).rows[0].family_id
    const holder = await pool.connect()
    let done = false
    let off!: Promise<Response>
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT pg_advisory_xact_lock(hashtext($1::text))', [family])
      await holder.query(
        `INSERT INTO native_refresh_tokens (user_id, token_hash, family_id, device_label, expires_at)
         VALUES ($1, $2, $3, 'Galaxy S25 Ultra', now() + interval '1 day')`,
        [ME, randomBytes(32).toString('hex'), family])
      off = patch(ME, 'deactivate').then(r => { done = true; return r })
      await new Promise(r => setTimeout(r, 300))
      expect(done).toBe(false)
      await holder.query('COMMIT')
    } finally {
      holder.release()
    }
    expect((await off).status).toBe(200)
    expect(await live(ME)).toBe(0)
    expect(phone.ok).toBe(true)
  })

  it('switches the account off and tells the admin when the sign-ins cannot be ended', async () => {
    const phone = await signIn(ME)
    await raw(`CREATE FUNCTION ${FAIL}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.id = '${ME}' AND NEW.sign_ins_valid_from IS DISTINCT FROM OLD.sign_ins_valid_from THEN
          RAISE EXCEPTION 'refused by test';
        END IF;
        RETURN NEW;
      END $$`)
    await raw(`CREATE TRIGGER ${FAIL} BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION ${FAIL}()`)

    const res = await patch(ME, 'deactivate')

    expect(res.status).toBe(424)
    expect((await res.json()).error).toMatch(/switched off/)
    expect((await row(ME)).is_active).toBe(false)
    expect(await bearer(phone.accessToken)).toBe(false)

    // Switching it on still has to end them, so while that fails the account stays off.
    await expect(patch(ME, 'activate')).rejects.toThrow()
    expect((await row(ME)).is_active).toBe(false)

    await dropFailure()
    expect((await patch(ME, 'activate')).status).toBe(200)
    expect(await bearer(phone.accessToken)).toBe(false)
    expect(await live(ME)).toBe(0)
  })
})
