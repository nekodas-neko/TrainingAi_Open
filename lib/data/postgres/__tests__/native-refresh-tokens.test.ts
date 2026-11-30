// #2076 (PR a). The native refresh-token table (migration 202610071636) and its repository methods,
// against a real Postgres: create and look up by hash, the hash is unique and is never returned,
// rotation keeps the family and links forward, a rotated token cannot rotate again, a family
// revokes together, the CHECKs refuse what the design rules out, every method but the hash lookup
// is scoped to its user, claude_ro withholds the hash, and the rows go with the account.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomBytes, randomUUID } from 'crypto'
import { hashRefreshToken, type RefreshTokenHash } from '@/lib/auth/refresh-token-hash'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER_A = testId('00000000-0000-4000-8000-0000000207a1')
const USER_B = testId('00000000-0000-4000-8000-0000000207b1')
const DOOMED = testId('00000000-0000-4000-8000-0000000207d1')

const DAY = 86_400_000
const newHash = (): RefreshTokenHash => hashRefreshToken(randomBytes(32).toString('base64url'))!
const inDays = (n: number) => new Date(Date.now() + n * DAY)

describe.skipIf(!canRun)('native_refresh_tokens (#2076)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const raw = (sql: string, params: unknown[] = []) => pool.query(sql, params)
  const create = (userId: string, over: Partial<Parameters<typeof repo.createNativeRefreshToken>[0]> = {}) =>
    repo.createNativeRefreshToken({ userId, tokenHash: newHash(), deviceLabel: 'Galaxy S25 Ultra', expiresAt: inDays(30), ...over })
  /** Make a row look issued two days ago and expired yesterday, within the expiry CHECK. */
  const expire = (id: string) =>
    raw(`UPDATE native_refresh_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1`, [id])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const id of [USER_A, USER_B, DOOMED]) {
      await raw(`DELETE FROM users WHERE id = $1`, [id])
      await raw(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`,
        [id, `native-refresh-${id.slice(-4)}@example.com`],
      )
    }
  })

  afterAll(async () => {
    if (!canRun) return
    await raw(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B, DOOMED]])
  })

  it('creates a token in a new family and finds it by its hash, without ever returning the hash', async () => {
    const tokenHash = newHash()
    const made = await create(USER_A, { tokenHash, deviceId: 'install-0001' })
    expect(made).toMatchObject({
      userId: USER_A, deviceLabel: 'Galaxy S25 Ultra', deviceId: 'install-0001',
      lastUsedAt: null, rotatedAt: null, replacedBy: null, revokedAt: null, revokedReason: null,
    })
    expect(made.familyId).toMatch(/^[0-9a-f-]{36}$/)
    expect(made.expiresAt.getTime()).toBeGreaterThan(Date.now())

    const found = await repo.findNativeRefreshTokenByHash(tokenHash)
    expect(found).toEqual(made)
    expect(found).not.toHaveProperty('tokenHash')
    expect(JSON.stringify(found)).not.toContain(tokenHash)

    expect(await repo.findNativeRefreshTokenByHash(newHash())).toBeNull()
    // Each sign-in is its own family.
    expect((await create(USER_A)).familyId).not.toBe(made.familyId)
  })

  it('finds a row by id only for its own user, in any state, without the hash', async () => {
    const made = await create(USER_A)
    expect(await repo.findNativeRefreshTokenById(USER_A, made.id)).toEqual(made)
    expect(await repo.findNativeRefreshTokenById(USER_B, made.id)).toBeNull()
    await repo.revokeNativeRefreshToken(USER_A, made.id, 'user')
    const revoked = await repo.findNativeRefreshTokenById(USER_A, made.id)
    expect(revoked?.revokedReason).toBe('user')
    expect(revoked).not.toHaveProperty('tokenHash')
  })

  it('stores the hash exactly as given, and refuses a second row with the same hash', async () => {
    const tokenHash = newHash()
    const made = await create(USER_A, { tokenHash })
    const { rows: [r] } = await raw(`SELECT token_hash FROM native_refresh_tokens WHERE id = $1`, [made.id])
    expect(r.token_hash).toBe(tokenHash)
    await expect(create(USER_B, { tokenHash })).rejects.toThrow()
  })

  it('refuses anything in token_hash that is not a lowercase 64-hex digest', async () => {
    for (const bad of ['a'.repeat(63), 'A'.repeat(64), randomBytes(32).toString('base64url'), 'g'.repeat(64)]) {
      await expect(raw(
        `INSERT INTO native_refresh_tokens (user_id, token_hash, family_id, device_label, expires_at)
         VALUES ($1, $2, gen_random_uuid(), 'x', now() + interval '1 day')`, [USER_A, bad],
      )).rejects.toThrow(/token_hash_check/)
    }
  })

  it('refuses a blank or long device label, a malformed device id, and a lifetime outside (0, 90 days]', async () => {
    await expect(create(USER_A, { deviceLabel: '' })).rejects.toThrow()
    await expect(create(USER_A, { deviceLabel: '   ' })).rejects.toThrow()
    await expect(create(USER_A, { deviceLabel: 'x'.repeat(81) })).rejects.toThrow()
    expect((await create(USER_A, { deviceLabel: 'x'.repeat(80) })).deviceLabel).toHaveLength(80)
    await expect(create(USER_A, { deviceId: 'short' })).rejects.toThrow()
    await expect(create(USER_A, { deviceId: 'has spaces in it' })).rejects.toThrow()
    await expect(create(USER_A, { expiresAt: inDays(-1) })).rejects.toThrow()
    await expect(create(USER_A, { expiresAt: inDays(91) })).rejects.toThrow()
    expect(await create(USER_A, { expiresAt: inDays(89) })).toBeTruthy()
  })

  it('revoked_at and revoked_reason are set together, and only to a known reason', async () => {
    const { id } = await create(USER_A)
    await expect(raw(`UPDATE native_refresh_tokens SET revoked_at = now() WHERE id = $1`, [id])).rejects.toThrow(/revoked_check/)
    await expect(raw(`UPDATE native_refresh_tokens SET revoked_reason = 'user' WHERE id = $1`, [id])).rejects.toThrow(/revoked_check/)
    await expect(raw(`UPDATE native_refresh_tokens SET revoked_at = now(), revoked_reason = 'stolen' WHERE id = $1`, [id]))
      .rejects.toThrow(/revoked_reason_check/)
    await expect(raw(`UPDATE native_refresh_tokens SET replaced_by = $1 WHERE id = $1`, [id])).rejects.toThrow(/replaced_check/)
  })

  it('rotation marks the old token used and rotated, links it to a new one in the same family, and happens once', async () => {
    const first = await create(USER_A, { deviceId: 'install-0002' })
    const nextHash = newHash()
    const second = await repo.rotateNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: nextHash, expiresAt: inDays(30) })
    expect(second).toMatchObject({
      userId: USER_A, familyId: first.familyId, deviceLabel: first.deviceLabel, deviceId: 'install-0002',
      rotatedAt: null, replacedBy: null, revokedAt: null,
    })
    expect(second!.id).not.toBe(first.id)
    expect(await repo.findNativeRefreshTokenByHash(nextHash)).toEqual(second)

    const old = await raw(`SELECT rotated_at, last_used_at, replaced_by FROM native_refresh_tokens WHERE id = $1`, [first.id])
    expect(old.rows[0].rotated_at).not.toBeNull()
    expect(old.rows[0].last_used_at).not.toBeNull()
    expect(old.rows[0].replaced_by).toBe(second!.id)

    // The old token again — what PR b reads as reuse. Nothing is written.
    const replay = newHash()
    expect(await repo.rotateNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: replay, expiresAt: inDays(30) })).toBeNull()
    expect(await repo.findNativeRefreshTokenByHash(replay)).toBeNull()
    // The rotated row is still found by its hash, so reuse can be told from "unknown".
    const { rows: [h] } = await raw(`SELECT token_hash FROM native_refresh_tokens WHERE id = $1`, [first.id])
    expect((await repo.findNativeRefreshTokenByHash(h.token_hash))?.rotatedAt).not.toBeNull()
  })

  it('regrant: within the grace, an unused successor is revoked and replaced in the same family', async () => {
    const first = await create(USER_A)
    const second = await repo.rotateNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    await raw(`UPDATE native_refresh_tokens SET rotated_at = now() - interval '30 seconds' WHERE id = $1`, [first.id])
    const regrant = (userId: string) => repo.regrantNativeRefreshToken({ userId, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30), graceSeconds: 60 })

    expect(await regrant(USER_B)).toBeNull()
    const third = await regrant(USER_A)
    expect(third).toMatchObject({ familyId: first.familyId, rotatedAt: null, revokedAt: null })
    const { rows } = await raw(`SELECT id, revoked_reason, replaced_by FROM native_refresh_tokens WHERE family_id = $1`, [first.familyId])
    expect(rows.find(r => r.id === second!.id)?.revoked_reason).toBe('rotation_reuse')
    expect(rows.find(r => r.id === first.id)?.replaced_by).toBe(third!.id)
    expect(rows.find(r => r.id === third!.id)?.revoked_reason).toBeNull()
  })

  it('regrant: nothing once the successor was used, or after the grace', async () => {
    const first = await create(USER_A)
    const second = await repo.rotateNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    await repo.rotateNativeRefreshToken({ userId: USER_A, id: second!.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const regrant = () => repo.regrantNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30), graceSeconds: 60 })
    expect(await regrant()).toBeNull()

    const late = await create(USER_A)
    await repo.rotateNativeRefreshToken({ userId: USER_A, id: late.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    await raw(`UPDATE native_refresh_tokens SET rotated_at = now() - interval '61 seconds' WHERE id = $1`, [late.id])
    expect(await repo.regrantNativeRefreshToken({ userId: USER_A, id: late.id, newTokenHash: newHash(), expiresAt: inDays(30), graceSeconds: 60 })).toBeNull()
    const { rows } = await raw(`SELECT count(*)::int AS n, count(revoked_at)::int AS revoked FROM native_refresh_tokens WHERE family_id IN ($1, $2)`, [first.familyId, late.familyId])
    expect(rows[0]).toEqual({ n: 5, revoked: 0 })
  })

  it('a family revoke waits for a rotation in progress, and revokes the successor it adds', async () => {
    const first = await create(USER_A)
    const client = await pool.connect()
    try {
      // A rotation mid-transaction: it holds the family lock and has inserted a successor that no
      // other transaction can see yet.
      await client.query('BEGIN')
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [first.familyId])
      await client.query(
        `INSERT INTO native_refresh_tokens (user_id, token_hash, family_id, device_label, expires_at)
         VALUES ($1, $2, $3, 'x', now() + interval '30 days')`, [USER_A, newHash(), first.familyId],
      )
      let settled = false
      const revoking = repo.revokeNativeRefreshTokenFamily(USER_A, first.familyId, 'rotation_reuse')
        .then(n => { settled = true; return n })
      await new Promise(r => setTimeout(r, 300))
      expect(settled).toBe(false)
      await client.query('COMMIT')
      expect(await revoking).toBe(2)
    } finally {
      client.release()
    }
    const { rows } = await raw(`SELECT count(*)::int AS live FROM native_refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL`, [first.familyId])
    expect(rows[0].live).toBe(0)
  })

  it('two rotations of the same token at once: exactly one wins', async () => {
    const t = await create(USER_A)
    const results = await Promise.all([1, 2, 3].map(() =>
      repo.rotateNativeRefreshToken({ userId: USER_A, id: t.id, newTokenHash: newHash(), expiresAt: inDays(30) })))
    expect(results.filter(Boolean)).toHaveLength(1)
    const { rows: [n] } = await raw(`SELECT count(*)::int AS n FROM native_refresh_tokens WHERE family_id = $1`, [t.familyId])
    expect(n.n).toBe(2)
  })

  it('a revoked or expired token does not rotate', async () => {
    const revoked = await create(USER_A)
    expect(await repo.revokeNativeRefreshToken(USER_A, revoked.id, 'sign_out')).toBe(true)
    expect(await repo.rotateNativeRefreshToken({ userId: USER_A, id: revoked.id, newTokenHash: newHash(), expiresAt: inDays(30) })).toBeNull()

    const expired = await create(USER_A)
    await expire(expired.id)
    expect(await repo.rotateNativeRefreshToken({ userId: USER_A, id: expired.id, newTokenHash: newHash(), expiresAt: inDays(30) })).toBeNull()
  })

  it('revoking one token keeps the first reason; a second revoke is a no-op', async () => {
    const t = await create(USER_A)
    expect(await repo.revokeNativeRefreshToken(USER_A, t.id, 'user')).toBe(true)
    expect(await repo.revokeNativeRefreshToken(USER_A, t.id, 'admin')).toBe(false)
    const found = await raw(`SELECT revoked_reason, revoked_at FROM native_refresh_tokens WHERE id = $1`, [t.id])
    expect(found.rows[0]).toMatchObject({ revoked_reason: 'user' })
    expect(found.rows[0].revoked_at).not.toBeNull()
  })

  it('revoking a family revokes every row in it, rotated ones included, and nothing outside it', async () => {
    const first = await create(USER_A)
    const second = await repo.rotateNativeRefreshToken({ userId: USER_A, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const third = await repo.rotateNativeRefreshToken({ userId: USER_A, id: second!.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const bystander = await create(USER_A)

    expect(await repo.revokeNativeRefreshTokenFamily(USER_A, first.familyId, 'rotation_reuse')).toBe(3)
    const { rows } = await raw(
      `SELECT id, revoked_reason FROM native_refresh_tokens WHERE family_id = $1 ORDER BY created_at, id`, [first.familyId])
    expect(rows.map(r => r.revoked_reason)).toEqual(['rotation_reuse', 'rotation_reuse', 'rotation_reuse'])
    expect(rows.map(r => r.id).sort()).toEqual([first.id, second!.id, third!.id].sort())
    expect((await repo.findNativeRefreshTokenByHash(
      (await raw(`SELECT token_hash FROM native_refresh_tokens WHERE id = $1`, [bystander.id])).rows[0].token_hash,
    ))?.revokedAt).toBeNull()
    // Already revoked: nothing left to change.
    expect(await repo.revokeNativeRefreshTokenFamily(USER_A, first.familyId, 'user')).toBe(0)
  })

  it('lists only live tokens (not rotated, revoked or expired), newest first, with no hash anywhere', async () => {
    await raw(`DELETE FROM native_refresh_tokens WHERE user_id = $1`, [USER_A])
    const older = await create(USER_A, { deviceLabel: 'Tablet' })
    const rotated = await create(USER_A, { deviceLabel: 'Phone' })
    const successor = await repo.rotateNativeRefreshToken({ userId: USER_A, id: rotated.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const revoked = await create(USER_A, { deviceLabel: 'Old phone' })
    await repo.revokeNativeRefreshToken(USER_A, revoked.id, 'user')
    const expired = await create(USER_A, { deviceLabel: 'Lost phone' })
    await expire(expired.id)

    const live = await repo.listActiveNativeRefreshTokens(USER_A)
    expect(live.map(t => t.id)).toEqual([successor!.id, older.id])
    const { rows } = await raw(`SELECT token_hash FROM native_refresh_tokens WHERE user_id = $1`, [USER_A])
    const text = JSON.stringify(live)
    for (const r of rows) expect(text).not.toContain(r.token_hash)
    for (const t of live) expect(Object.keys(t)).not.toContain('tokenHash')
  })

  it('lists one signed-in device per live family, dated from the sign-in and not the last rotation (#3280)', async () => {
    await raw(`DELETE FROM native_refresh_tokens WHERE user_id = $1`, [USER_A])
    const phone = await create(USER_A, { deviceLabel: 'Galaxy S25 Ultra' })
    await raw(`UPDATE native_refresh_tokens SET created_at = now() - interval '20 days' WHERE id = $1`, [phone.id])
    const refreshed = await repo.rotateNativeRefreshToken({ userId: USER_A, id: phone.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const tablet = await create(USER_A, { deviceLabel: 'Galaxy Tab S9' })
    await raw(`UPDATE native_refresh_tokens SET created_at = now() - interval '3 days' WHERE id = $1`, [tablet.id])
    const gone = await create(USER_A, { deviceLabel: 'Pixel 8' })
    await repo.revokeNativeRefreshTokenFamily(USER_A, gone.familyId, 'user')
    const other = await create(USER_B, { deviceLabel: 'B phone' })

    const devices = await repo.listNativeDevices(USER_A)
    expect(devices.map(d => d.deviceLabel)).toEqual(['Galaxy Tab S9', 'Galaxy S25 Ultra'])
    const [, s25] = devices
    expect(s25.familyId).toBe(phone.familyId)
    // Signed in 20 days ago; the live token is the refresh issued just now.
    expect(Date.now() - s25.signedInAt.getTime()).toBeGreaterThan(19 * DAY)
    expect(s25.lastUsedAt.getTime()).toBe(refreshed!.createdAt.getTime())
    expect((await repo.listNativeDevices(USER_B)).map(d => d.familyId)).toEqual([other.familyId])
    const text = JSON.stringify(devices)
    expect(text).not.toContain('tokenHash')
    expect(Object.keys(devices[0]).sort()).toEqual(['deviceLabel', 'familyId', 'lastUsedAt', 'signedInAt'])
  })

  it('is scoped to the user: B cannot list, rotate or revoke A\'s tokens or family', async () => {
    const a = await create(USER_A)
    expect((await repo.listActiveNativeRefreshTokens(USER_B)).map(t => t.id)).not.toContain(a.id)
    expect(await repo.rotateNativeRefreshToken({ userId: USER_B, id: a.id, newTokenHash: newHash(), expiresAt: inDays(30) })).toBeNull()
    expect(await repo.revokeNativeRefreshToken(USER_B, a.id, 'user')).toBe(false)
    expect(await repo.revokeNativeRefreshTokenFamily(USER_B, a.familyId, 'user')).toBe(0)
    const { rows: [r] } = await raw(`SELECT rotated_at, revoked_at FROM native_refresh_tokens WHERE id = $1`, [a.id])
    expect(r).toEqual({ rotated_at: null, revoked_at: null })
    expect(await repo.rotateNativeRefreshToken({ userId: USER_A, id: randomUUID(), newTokenHash: newHash(), expiresAt: inDays(30) })).toBeNull()
  })

  it('claude_ro shows the owner\'s rows without the hash', async () => {
    const { rows: cols } = await raw(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'claude_ro' AND table_name = 'native_refresh_tokens'`)
    const names = cols.map(c => c.column_name)
    expect(names).toContain('family_id')
    expect(names).not.toContain('token_hash')

    const mine = await create(USER_A)
    const theirs = await create(USER_B)
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      await c.query(`SELECT set_config('app.claude_ro_owner', $1, true)`, [USER_A])
      const { rows } = await c.query(`SELECT id FROM claude_ro.native_refresh_tokens WHERE id = ANY($1::uuid[])`, [[mine.id, theirs.id]])
      expect(rows.map(r => r.id)).toEqual([mine.id])
    } finally {
      await c.query('ROLLBACK')
      c.release()
    }
  })

  it('goes with the account, a rotated chain included', async () => {
    const first = await create(DOOMED)
    await repo.rotateNativeRefreshToken({ userId: DOOMED, id: first.id, newTokenHash: newHash(), expiresAt: inDays(30) })
    const result = await repo.deleteAccount(DOOMED)
    expect(result.deleted).toBe(true)
    const { rows: [r] } = await raw(`SELECT count(*)::int AS n FROM native_refresh_tokens WHERE user_id = $1`, [DOOMED])
    expect(r.n).toBe(0)
  })
})
