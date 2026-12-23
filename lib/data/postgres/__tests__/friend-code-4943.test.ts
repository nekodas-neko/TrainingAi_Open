// #4943 — eight-character friend codes. Real Postgres, made-up accounts.
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const { session } = vi.hoisted(() => ({ session: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (session.user ? { user: { id: session.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', async (actual) => ({ ...await actual<object>(), rateLimit: () => true }))

const PIA = '00000000-0000-4000-8000-000000f49431'
const QUIN = '00000000-0000-4000-8000-000000f49432'
const ALL = [PIA, QUIN]
const FORMAT = /^TAI-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/
const NEW_EMAIL = 'codes-4943-new@example.com'

describe.skipIf(!canRun)('friend codes (#4943)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  const codeOf = async (id: string) =>
    (await pool.query(`SELECT friend_code FROM users WHERE id = $1`, [id])).rows[0]?.friend_code as string | null
  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[]) OR email = $2`, [ALL, NEW_EMAIL])

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    pool = getPool()
    db = getDb()
  })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    await wipe()
    for (const [id, name, code] of [[PIA, 'pia', null], [QUIN, 'quin', 'TAI-QUQUQUQU']] as const) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $2, $3)`,
        [id, `codes-4943-${name}@example.com`, code])
    }
  })

  describe('making a code', () => {
    it('a new account gets eight characters with no look-alikes', async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const user = await new PostgresWorkoutRepository().upsertUser({ email: NEW_EMAIL, name: 'New Person', timezone: 'Australia/Brisbane' }, true)
      expect(user.friendCode).toMatch(FORMAT)
      expect(await codeOf(user.id)).toBe(user.friendCode)
    })

    it('retries on a collision, on the unique constraint', async () => {
      const { assignFriendCode } = await import('@/lib/data/postgres/friend-code')
      const offered = ['TAI-QUQUQUQU', 'TAI-PAPAPAPA']
      let asked = 0
      const code = await assignFriendCode(db, PIA, { generate: () => offered[asked++] })
      expect([code, asked]).toEqual(['TAI-PAPAPAPA', 2])
      expect(await codeOf(PIA)).toBe('TAI-PAPAPAPA')
      expect(await codeOf(QUIN)).toBe('TAI-QUQUQUQU')
    })

    it('keeps a code already there when only a missing one is wanted', async () => {
      const { assignFriendCode } = await import('@/lib/data/postgres/friend-code')
      expect(await assignFriendCode(db, QUIN, { onlyIfMissing: true })).toBe('TAI-QUQUQUQU')
    })
  })

  // Run against a copy of the users table in a schema of its own: on the shared one it would replace
  // the codes other test files are looking people up by.
  describe('the migration that replaces old codes', () => {
    const SCHEMA = 'friend_code_migration_4943'
    const OLD = ['TAI-0A1B', 'TAI-ZZ99', 'PREVIEWX', 'TAI-ABCDEFG1']
    const NEW = 'TAI-HJKMNPQR'

    it('replaces each old code once, and touches nothing else', async () => {
      const { readFileSync, readdirSync } = await import('node:fs')
      const dir = 'lib/data/postgres/migrations'
      const file = readdirSync(dir).find(f => f.endsWith('_replace_friend_codes.sql'))!
      const migration = readFileSync(`${dir}/${file}`, 'utf-8')
      const client = await pool.connect()
      try {
        await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`)
        await client.query(`CREATE TABLE ${SCHEMA}.users (LIKE public.users INCLUDING ALL)`)
        await client.query(`SET search_path TO ${SCHEMA}, public`)
        for (const [i, code] of [...OLD, NEW, null, null].entries()) {
          await client.query(`INSERT INTO users (email, friend_code) VALUES ($1, $2)`, [`row${i}@example.com`, code])
        }
        const rows = async () => (await client.query(
          `SELECT email, friend_code, to_jsonb(u) - 'friend_code' AS rest FROM users u ORDER BY email`)).rows
        const before = await rows()
        await client.query(migration)
        const once = await rows()
        await client.query(migration)
        expect(await rows()).toEqual(once)

        const codes = once.map(r => r.friend_code as string | null)
        for (const code of codes.slice(0, OLD.length)) expect(code).toMatch(FORMAT)
        expect(codes.slice(OLD.length)).toEqual([NEW, null, null])
        const made = codes.filter(Boolean)
        expect(new Set(made).size).toBe(made.length)
        expect(once.map(r => r.rest)).toEqual(before.map(r => r.rest))
      } finally {
        await client.query(`RESET search_path; DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
        client.release()
      }
    })
  })

  describe('typing a code in', () => {
    const CODE = 'TAI-QUQUQUQU'
    const FORMS = [
      CODE, 'tai-ququququ', 'QUQUQUQU', 'ququ ququ', 'TAIQUQUQUQU', 'tai ququququ',
      '  TAI-QUQUQUQU  ', 'TAI - QUQU QUQU', 'tai\u2013ququququ',
    ]
    const ROUTES = [
      ['friend request', () => import('@/app/api/friends/route'),
        `SELECT count(*)::int AS n FROM friendships WHERE requester_id = $1 AND addressee_id = $2`,
        `DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2`],
      ['trainer request', () => import('@/app/api/trainer/relationships/route'),
        `SELECT count(*)::int AS n FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2`,
        `DELETE FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2`],
    ] as const

    describe.each(ROUTES)('the %s route', (_name, route, countSql, clearSql) => {
      async function ask(typed: string) {
        session.user = PIA
        await pool.query(clearSql, [PIA, QUIN])
        const { POST } = await route()
        const res = await POST(new Request('http://localhost/api', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emailOrCode: typed }),
        }))
        expect(res.status).toBe(202)
        return (await pool.query(countSql, [PIA, QUIN])).rows[0].n as number
      }

      it.each(FORMS)('finds the account from %j', async typed => {
        expect(await ask(typed)).toBe(1)
      })

      it('finds nobody by a code that was replaced', async () => {
        const { assignFriendCode } = await import('@/lib/data/postgres/friend-code')
        await assignFriendCode(db, QUIN)
        expect(await ask(CODE)).toBe(0)
        expect(await ask((await codeOf(QUIN))!.toLowerCase())).toBe(1)
      })
    })

    it('leaves an email, and anything not code-shaped, as typed but upper-cased', async () => {
      const { friendCodeFromInput } = await import('@/lib/data/postgres/friend-code')
      expect(friendCodeFromInput('qu-qu ququ@example.com')).toBe('QU-QU QUQU@EXAMPLE.COM')
      expect(friendCodeFromInput('ququ')).toBe('QUQU')
      expect(friendCodeFromInput('TAI-QUQUQUQ1')).toBe('TAI-QUQUQUQ1')
    })
  })
})
