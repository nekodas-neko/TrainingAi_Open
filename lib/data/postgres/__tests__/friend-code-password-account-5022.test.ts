// #5022. An account made with a password, and a Google account linked to one, never got a friend
// code. Real Postgres, made-up accounts.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const { session } = vi.hoisted(() => ({ session: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (session.user ? { user: { id: session.user, timezone: 'Australia/Brisbane' } } : null)),
}))

const ID = randomUUID()
const EMAIL = `codes-5022-${ID}@example.invalid`
const NEW_EMAIL = `codes-5022-new-${ID}@example.invalid`
const FORMAT = /^TAI-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/

describe.skipIf(!canRun)('a friend code for a password account (#5022)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/postgres/adapter').PostgresWorkoutRepository
  const codeOf = async (email: string) =>
    (await pool.query(`SELECT friend_code FROM users WHERE email = $1`, [email])).rows[0]?.friend_code as string | null
  const wipe = () => pool.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [[EMAIL, NEW_EMAIL]])

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
    repo = new PostgresWorkoutRepository()
  })
  beforeEach(async () => {
    await wipe()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)`,
      [ID, EMAIL])
    session.user = ID
  })
  afterAll(async () => { if (canRun) await wipe() })

  it('is given when the account is made', async () => {
    const user = await repo.createEmailUser(NEW_EMAIL, 'hash')
    expect(user.friendCode).toMatch(FORMAT)
    expect(await codeOf(NEW_EMAIL)).toBe(user.friendCode)
  })

  it('is given on the first profile read, one code for two reads at once', async () => {
    const { GET } = await import('@/app/api/user/profile/route')
    const answers = await Promise.all([GET(), GET()].map(async r => (await r).json()))
    const codes = answers.map(a => a.user.friendCode)
    expect(codes[0]).toMatch(FORMAT)
    expect(codes).toEqual([codes[0], codes[0]])
    expect(await codeOf(EMAIL)).toBe(codes[0])
    expect((await (await GET()).json()).user.friendCode).toBe(codes[0])
  })

  it('is given when Google is linked onto the account', async () => {
    expect(await repo.linkOAuthAccount(ID, `google-${ID}`)).toBe(true)
    expect(await codeOf(EMAIL)).toMatch(FORMAT)
  })
})
