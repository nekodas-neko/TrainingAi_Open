// #3948: Signed-in devices leaves out a phone the account's sign-in cut-off has already signed out.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000394801'

describe.skipIf(!canRun)('Signed-in devices after the sign-in cut-off moves (#3948)', () => {
  let pool: import('pg').Pool
  const raw = (sql: string, params: unknown[] = []) => pool.query(sql, params)

  beforeAll(async () => {
    vi.stubEnv('AUTH_SECRET', 'devices-cutoff-test-secret-long-enough-for-hs256')
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await raw(`DELETE FROM users WHERE id = $1`, [USER])
    await raw(
      `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, 'devices-cutoff@example.com', 'x', 'Australia/Brisbane', true)`,
      [USER],
    )
  })
  afterAll(async () => {
    if (!canRun) return
    await raw(`DELETE FROM users WHERE id = $1`, [USER])
    vi.unstubAllEnvs()
  })

  it('lists only the phones that still work, and revokes nothing', async () => {
    const { getRepositoryAsync } = await import('@/lib/data')
    const { issueNativeSession, rotateNativeSession, presentedNativeFamily } = await import('@/lib/auth/mobile/session')
    const repo = await getRepositoryAsync()
    const user = (await repo.getUserById(USER))!

    const old = await issueNativeSession(user, { label: 'Old phone', id: 'install-old-0001' })
    // What a sign-out on the web writes: the cut-off, and no change to the phones' rows. The fraction
    // of a second is what tells rounding up from rounding down.
    await raw(`UPDATE users SET sign_ins_valid_from = clock_timestamp() WHERE id = $1`, [USER])
    const held = await issueNativeSession(user, { label: 'This phone', id: 'install-held-0001' })

    const devices = await repo.listNativeDevices(USER)
    expect(devices.map(d => d.deviceLabel)).toEqual(['This phone'])
    const headers = new Headers({ authorization: `Bearer ${held.accessToken}` })
    expect(devices[0].familyId).toBe(await presentedNativeFamily(headers, USER))

    const { rows } = await raw(`SELECT count(*)::int AS n FROM native_refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [USER])
    expect(rows).toEqual([{ n: 2 }])
    expect((await rotateNativeSession(old.refreshToken)).ok).toBe(false)
    expect((await rotateNativeSession(held.refreshToken)).ok).toBe(true)
    expect((await repo.listNativeDevices(USER)).map(d => d.deviceLabel)).toEqual(['This phone'])
  })
})
