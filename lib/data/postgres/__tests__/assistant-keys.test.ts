// #5019. `assistant_keys` and its repository methods against a real Postgres: only a live key on a
// switched-on account is found by hash, the hash never comes back (not in a row, not in an error),
// every other method is scoped to its user, the live-key limit holds under concurrency, last-used
// is written at most once a minute, claude_ro withholds the hash and the rows go with the account.
//
// Runs only against a real local dev Postgres — skips cleanly without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { randomBytes } from 'crypto'
import { ASSISTANT_AREAS, ASSISTANT_KEY_PREFIX, MAX_LIVE_ASSISTANT_KEYS, type AssistantArea } from '@trainingai/shared/assistant/key'
import { hashAssistantKey } from '@/lib/auth/assistant-key-hash'

const canRun = !!process.env.DATABASE_URL
const USER_A = '00000000-0000-4000-8000-0000000501a1'
const USER_B = '00000000-0000-4000-8000-0000000501b1'
const DOOMED = '00000000-0000-4000-8000-0000000501d1'

const newKey = () => ASSISTANT_KEY_PREFIX + randomBytes(32).toString('base64url')

describe.skipIf(!canRun)('assistant_keys (#5019)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const raw = (sql: string, params: unknown[] = []) => pool.query(sql, params)
  const create = async (userId: string, over: Partial<Parameters<typeof repo.createAssistantKey>[0]> = {}) => {
    const key = newKey()
    const keyHash = hashAssistantKey(key)!
    const row = await repo.createAssistantKey({ userId, name: 'Desktop', keyHash, last4: key.slice(-4), areas: ['body'], ...over })
    return { row, keyHash, key }
  }
  const expire = (id: string) =>
    raw(`UPDATE assistant_keys SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1`, [id])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const id of [USER_A, USER_B, DOOMED]) {
      await raw(`DELETE FROM users WHERE id = $1`, [id])
      await raw(
        `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)`,
        [id, `assistant-key-${id.slice(-4)}@example.com`],
      )
    }
  })

  beforeEach(async () => {
    await raw(`DELETE FROM assistant_keys WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B, DOOMED]])
    await raw(`UPDATE users SET is_active = true WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B, DOOMED]])
  })

  afterAll(async () => {
    if (!canRun) return
    await raw(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B, DOOMED]])
  })

  it('creates a key and finds it by its hash, never returning the hash', async () => {
    const { row, keyHash, key } = await create(USER_A, { name: '  Laptop  ', areas: ['food', 'body', 'food'] })
    expect(row).toMatchObject({ userId: USER_A, name: 'Laptop', last4: key.slice(-4), areas: ['food', 'body'], lastUsedAt: null, expiresAt: null, revokedAt: null })
    const found = await repo.findLiveAssistantKeyByHash(keyHash)
    expect(found).toEqual(row)
    const [listed] = await repo.listAssistantKeys(USER_A)
    for (const v of [row, found, listed]) {
      expect(v).not.toHaveProperty('keyHash')
      expect(JSON.stringify(v)).not.toContain(keyHash)
    }
    expect(await repo.findLiveAssistantKeyByHash(hashAssistantKey(newKey())!)).toBeNull()
  })

  it('answers null alike for a revoked key, an expired key and a switched-off account', async () => {
    const revoked = await create(USER_A)
    expect(await repo.revokeAssistantKey(USER_A, revoked.row.id)).toBe(true)
    expect(await repo.revokeAssistantKey(USER_A, revoked.row.id)).toBe(false)
    const expired = await create(USER_A, { expiresAt: new Date(Date.now() + 86_400_000) })
    expect(await repo.findLiveAssistantKeyByHash(expired.keyHash)).not.toBeNull()
    await expire(expired.row.id)
    const off = await create(USER_B)
    await raw(`UPDATE users SET is_active = false WHERE id = $1`, [USER_B])
    for (const k of [revoked, expired, off]) expect(await repo.findLiveAssistantKeyByHash(k.keyHash)).toBeNull()
    // The list still shows what happened to them.
    expect(await repo.listAssistantKeys(USER_A)).toHaveLength(2)
  })

  it('keeps list, revoke and touch to the caller’s own keys', async () => {
    const theirs = await create(USER_B)
    expect(await repo.listAssistantKeys(USER_A)).toEqual([])
    expect(await repo.revokeAssistantKey(USER_A, theirs.row.id)).toBe(false)
    expect(await repo.touchAssistantKeyLastUsed(USER_A, theirs.row.id)).toBe(false)
    expect(await repo.findLiveAssistantKeyByHash(theirs.keyHash)).toEqual(theirs.row)
  })

  it('refuses a key past the live limit, even when two creates race for the last place', async () => {
    for (let i = 0; i < MAX_LIVE_ASSISTANT_KEYS - 1; i++) await create(USER_A)
    const two = await Promise.allSettled([create(USER_A), create(USER_A)])
    expect(two.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(two.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } })
    expect(await repo.listAssistantKeys(USER_A)).toHaveLength(MAX_LIVE_ASSISTANT_KEYS)
    // Revoked and expired keys leave room; another account is not affected.
    const [first, second] = await repo.listAssistantKeys(USER_A)
    await repo.revokeAssistantKey(USER_A, first.id)
    await expire(second.id)
    await create(USER_A)
    await create(USER_A)
    await create(USER_B)
  })

  it('writes last-used at most once a minute', async () => {
    const { row } = await create(USER_A)
    expect(await repo.touchAssistantKeyLastUsed(USER_A, row.id)).toBe(true)
    const [first] = await repo.listAssistantKeys(USER_A)
    expect(first.lastUsedAt).not.toBeNull()
    expect(await repo.touchAssistantKeyLastUsed(USER_A, row.id)).toBe(false)
    expect((await repo.listAssistantKeys(USER_A))[0].lastUsedAt).toEqual(first.lastUsedAt)
    await raw(`UPDATE assistant_keys SET last_used_at = now() - interval '61 seconds' WHERE id = $1`, [row.id])
    expect(await repo.touchAssistantKeyLastUsed(USER_A, row.id)).toBe(true)
  })

  it('the database refuses a bad area, no area, a repeated hash and a blank name, and the error carries no hash', async () => {
    const taken = await create(USER_A)
    const attempts: Partial<Parameters<typeof repo.createAssistantKey>[0]>[] = [
      { areas: ['everything' as AssistantArea] },
      { areas: [] },
      { keyHash: taken.keyHash },
      { name: '   ' },
    ]
    for (const over of attempts) {
      const keyHash = over.keyHash ?? hashAssistantKey(newKey())!
      const err = await create(USER_A, { keyHash, ...over }).then(() => null, (e: Error & { cause?: unknown }) => e)
      expect(err).not.toBeNull()
      expect(`${err!.message} ${err!.stack} ${JSON.stringify(err)} ${String(err!.cause)}`).not.toContain(keyHash)
    }
    // Every area the app names is one the database accepts.
    await create(USER_A, { areas: [...ASSISTANT_AREAS] })
  })

  it('claude_ro shows the row without its hash', async () => {
    const { rows } = await raw(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'claude_ro' AND table_name = 'assistant_keys'`)
    const cols = rows.map(r => r.column_name)
    expect(cols).toContain('last4')
    expect(cols).not.toContain('key_hash')
  })

  it('the rows go when the account is deleted', async () => {
    await create(DOOMED)
    expect((await repo.deleteAccount(DOOMED)).deleted).toBe(true)
    const { rows: [r] } = await raw(`SELECT count(*)::int AS n FROM assistant_keys WHERE user_id = $1`, [DOOMED])
    expect(r.n).toBe(0)
  })
})
