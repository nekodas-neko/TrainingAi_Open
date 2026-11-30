// LA-61 — the repository normalises an email on the way in and matches stored rows by lower(email),
// so `Alice@x.com` and `alice@x.com` are one account and one invite. The lookups use lower() rather
// than an exact match so a row the migration could not normalise (a collision it deliberately left
// alone) is still found.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { testName } from '@/lib/__tests__/test-ids'

const canRun = !!process.env.DATABASE_URL
const T = '-' + testName('x').split(' ')[1] // per-process tag: keeps this run's emails and its cleanup off another run's rows

describe.skipIf(!canRun)('email normalisation at the repository boundary (LA-61)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const cleanup = async () => {
    await pool.query(`DELETE FROM users WHERE lower(email) LIKE '%la61-repo${T}%'`)
    await pool.query(`DELETE FROM invited_emails WHERE lower(email) LIKE '%la61-repo${T}%'`)
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await cleanup()
  })

  afterAll(async () => { if (canRun) await cleanup() })

  it('finds a stored mixed-case account from any spelling', async () => {
    await pool.query(`INSERT INTO users (email, password_hash) VALUES ('Legacy.LA61-repo${T}@Example.com', 'x')`)
    const u = await repo.getUserByEmail(`  legacy.la61-REPO${T}@example.COM `)
    expect(u?.email).toBe(`Legacy.LA61-repo${T}@Example.com`)
  })

  it('stores a new email-and-password account normalised', async () => {
    const u = await repo.createEmailUser(`  New.LA61-repo${T}@Example.com `, 'x')
    expect(u.email).toBe(`new.la61-repo${T}@example.com`)
    expect((await repo.getUserByEmail(`NEW.la61-repo${T}@example.com`))?.id).toBe(u.id)
  })

  it('stores an OAuth account normalised, and a second spelling reaches the same row', async () => {
    const a = await repo.upsertUser({ email: `OAuth.LA61-repo${T}@Example.com`, name: null, oauthSub: null } as never, true)
    const b = await repo.upsertUser({ email: `oauth.la61-repo${T}@example.com`, name: null, oauthSub: null } as never, true)
    expect(a.email).toBe(`oauth.la61-repo${T}@example.com`)
    expect(b.id).toBe(a.id)
  })

  it('invites are one address regardless of case — added, checked and removed', async () => {
    await repo.addInvite(`Inv.LA61-repo${T}@Example.com`)
    expect((await pool.query(`SELECT email FROM invited_emails WHERE lower(email) = 'inv.la61-repo${T}@example.com'`)).rows)
      .toEqual([{ email: `inv.la61-repo${T}@example.com` }])
    expect(await repo.isInvited(` INV.la61-repo${T}@example.com`)).toBe(true)
    await repo.removeInvite(`inv.LA61-REPO${T}@example.com`)
    expect(await repo.isInvited(`inv.la61-repo${T}@example.com`)).toBe(false)
  })

  it('a stored mixed-case invite still counts, and can still be removed', async () => {
    await pool.query(`INSERT INTO invited_emails (email) VALUES ('Old.LA61-repo${T}@Example.com')`)
    expect(await repo.isInvited(`old.la61-repo${T}@example.com`)).toBe(true)
    await repo.removeInvite(`old.la61-repo${T}@example.com`)
    expect(await repo.isInvited(`Old.LA61-repo${T}@Example.com`)).toBe(false)
  })
})
