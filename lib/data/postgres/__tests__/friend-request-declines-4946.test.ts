// #4946 — a declined friend request is remembered, so the same person cannot ask the same person again
// for REQUEST_COOLDOWN_DAYS. Real Postgres, made-up accounts, the real routes and slices; only the
// session and the rate limiter are stubbed. The clock is held with fake Date only (pg's timers stay
// real), and every day offset is read from the cool-off constant, never written as a number.
//
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { sql } from 'drizzle-orm'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000f4961'
const BEN = '00000000-0000-4000-8000-0000000f4962'
const CY = '00000000-0000-4000-8000-0000000f4963'
const ALL = [ADA, BEN, CY]
const CODES: Record<string, string> = { [ADA]: 'TST-A946', [BEN]: 'TST-B946', [CY]: 'TST-C946' }

const { state } = vi.hoisted(() => ({ state: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const ONE_ANSWER = { message: 'If that account exists, the request was sent or is already there' }
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const DAY = 86_400_000

describe.skipIf(!canRun)('a declined friend request is remembered (#4946)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let COOLDOWN: number
  const as = (id: string | null) => { state.user = id }
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const count = async (q: string, args: unknown[] = []) => (await pool.query(q, args)).rows[0].n as number
  const requests = (from: string, to: string) =>
    count(`SELECT count(*)::int AS n FROM friendships WHERE requester_id = $1 AND addressee_id = $2`, [from, to])
  const declines = (from: string, to: string) =>
    count(`SELECT count(*)::int AS n FROM friend_request_declines WHERE requester_id = $1 AND recipient_id = $2`, [from, to])

  /** `from` asks `to` through the real route; every outcome must be the one 202 answer. */
  async function ask(from: string, to: string) {
    const { POST } = await import('@/app/api/friends/route')
    as(from)
    const res = await POST(new Request('http://localhost/api/friends', {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ emailOrCode: CODES[to] }),
    }))
    expect([res.status, await res.json()]).toEqual([202, ONE_ANSWER])
  }
  async function pendingId(from: string, to: string) {
    const { rows } = await pool.query(
      `SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`, [from, to])
    expect(rows).toHaveLength(1)
    return rows[0].id as string
  }
  async function respond(by: string, friendshipId: string, action: 'accept' | 'decline') {
    const { PATCH } = await import('@/app/api/friends/[id]/route')
    as(by)
    const res = await PATCH(new Request(`http://localhost/api/friends/${friendshipId}`, {
      method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ action }),
    }), ctx(friendshipId))
    expect(res.status).toBeLessThan(300)
  }
  async function unfriend(by: string, friendshipId: string) {
    const { DELETE } = await import('@/app/api/friends/[id]/route')
    as(by)
    expect((await DELETE(new Request(`http://localhost/api/friends/${friendshipId}`, { method: 'DELETE' }), ctx(friendshipId))).status).toBeLessThan(300)
  }
  /** ADA asks BEN and BEN declines, at the held clock. */
  async function declinedOnce() {
    await ask(ADA, BEN)
    await respond(BEN, await pendingId(ADA, BEN), 'decline')
    expect(await requests(ADA, BEN)).toBe(0)
  }

  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
  async function seedUsers() {
    for (const id of ALL) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3, $4) ON CONFLICT (id) DO NOTHING`,
        [id, `declines-4946-${id.slice(-4)}@example.com`, `Person ${id.slice(-4)}`, CODES[id]])
    }
  }

  let t0: number
  const at = (days: number) => vi.setSystemTime(new Date(t0 + days * DAY))

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    pool = getPool()
    db = getDb()
    COOLDOWN = (await import('@/lib/data/postgres/slices/social')).REQUEST_COOLDOWN_DAYS
    await wipe()
  })
  afterAll(async () => { if (canRun) await wipe() })

  beforeEach(async () => {
    as(null)
    await wipe()
    await seedUsers()
    // Local midday, so no offset lands near a day boundary.
    t0 = new Date().setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'], now: t0 })
  })
  afterEach(() => { vi.useRealTimers() })

  describe('asking again after a decline', () => {
    it('on the day of the decline creates nothing and answers the same', async () => {
      await declinedOnce()
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(0)
    })

    it('on the last day of the cool-off creates nothing', async () => {
      await declinedOnce()
      at(COOLDOWN - 1)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(0)
    })

    it('after the cool-off works as before, and a second decline starts a new one', async () => {
      await declinedOnce()
      at(COOLDOWN + 1)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(1)
      await respond(BEN, await pendingId(ADA, BEN), 'decline')
      at(COOLDOWN + 2)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(0)
      at(2 * COOLDOWN + 2)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(1)
    })

    it('only holds back the one who was declined: someone else asking the decliner is untouched', async () => {
      await declinedOnce()
      await ask(CY, BEN)
      expect(await requests(CY, BEN)).toBe(1)
    })

    it('a decline by someone who is not the request\'s recipient records nothing', async () => {
      await ask(ADA, BEN)
      const id = await pendingId(ADA, BEN)
      const { PATCH } = await import('@/app/api/friends/[id]/route')
      as(CY)
      await PATCH(new Request(`http://localhost/api/friends/${id}`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ action: 'decline' }),
      }), ctx(id))
      expect(await requests(ADA, BEN)).toBe(1)
      expect(await count(`SELECT count(*)::int AS n FROM friend_request_declines WHERE requester_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })
  })

  describe('the reverse direction', () => {
    it('the one who declined can ask at once, and that clears their no', async () => {
      await declinedOnce()
      await ask(BEN, ADA)
      expect(await requests(BEN, ADA)).toBe(1)
      expect(await declines(ADA, BEN)).toBe(0)
      await respond(ADA, await pendingId(BEN, ADA), 'accept')
      const { getFriendIds } = await import('@/lib/data/postgres/slices/social')
      expect(await getFriendIds(db, ADA)).toEqual([BEN])
    })

    it('the one who was declined accepting a later request from the decliner works', async () => {
      await declinedOnce()
      await ask(BEN, ADA)
      // ADA "sending" to BEN while BEN's request waits accepts it, as it always has.
      await ask(ADA, BEN)
      expect(await count(`SELECT count(*)::int AS n FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'accepted'`, [BEN, ADA])).toBe(1)
    })
  })

  describe('an unfriend is not a decline', () => {
    it('either side can ask again straight after an unfriend', async () => {
      await ask(ADA, BEN)
      await respond(BEN, await pendingId(ADA, BEN), 'accept')
      const { rows } = await pool.query(`SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2`, [ADA, BEN])
      await unfriend(BEN, rows[0].id)
      expect(await declines(ADA, BEN) + await declines(BEN, ADA)).toBe(0)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(1)

      await respond(BEN, await pendingId(ADA, BEN), 'accept')
      const again = await pool.query(`SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2`, [ADA, BEN])
      await unfriend(ADA, again.rows[0].id)
      await ask(BEN, ADA)
      expect(await requests(BEN, ADA)).toBe(1)
    })
  })

  describe('account deletion', () => {
    it('deleting either account takes the decline with it', async () => {
      const { deleteAccount } = await import('@/lib/data/postgres/slices/account-deletion')
      await declinedOnce()
      await ask(CY, BEN)
      await respond(BEN, await pendingId(CY, BEN), 'decline')
      expect(await declines(ADA, BEN)).toBe(1)
      expect(await declines(CY, BEN)).toBe(1)
      await deleteAccount(db, ADA)
      expect(await declines(ADA, BEN)).toBe(0)
      expect(await declines(CY, BEN)).toBe(1)
      await deleteAccount(db, BEN)
      expect(await count(`SELECT count(*)::int AS n FROM friend_request_declines WHERE requester_id = ANY($1::uuid[]) OR recipient_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })
  })

  describe('removing a pending request with DELETE (#4957)', () => {
    it('by its recipient counts as a decline', async () => {
      await ask(ADA, BEN)
      await unfriend(BEN, await pendingId(ADA, BEN))
      expect(await requests(ADA, BEN)).toBe(0)
      expect(await declines(ADA, BEN)).toBe(1)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(0)
      at(COOLDOWN + 1)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(1)
    })

    it('by its sender is a withdrawal and records nothing', async () => {
      await ask(ADA, BEN)
      await unfriend(ADA, await pendingId(ADA, BEN))
      expect(await declines(ADA, BEN) + await declines(BEN, ADA)).toBe(0)
      await ask(ADA, BEN)
      expect(await requests(ADA, BEN)).toBe(1)
    })

    it('by someone who is neither end removes and records nothing', async () => {
      await ask(ADA, BEN)
      await unfriend(CY, await pendingId(ADA, BEN))
      expect(await requests(ADA, BEN)).toBe(1)
      expect(await declines(ADA, BEN)).toBe(0)
    })

    it('once it is accepted, the recipient removing it is an unfriend and records nothing', async () => {
      await ask(ADA, BEN)
      const id = await pendingId(ADA, BEN)
      await respond(BEN, id, 'accept')
      await unfriend(BEN, id)
      expect(await declines(ADA, BEN)).toBe(0)
    })
  })

  // #4957. Two connections: one stands in for `deleteAccount` (users FOR UPDATE, then the cascade),
  // the other is the real slice call. It must wait at the user rows, holding no friend row.
  describe('against an account deletion running at the same moment', () => {
    async function whileDeletingAda(act: () => Promise<unknown>) {
      const deleter = await pool.connect()
      try {
        await deleter.query('BEGIN')
        const { rows: [{ pid }] } = await deleter.query('SELECT pg_backend_pid() AS pid')
        await deleter.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [ADA])
        const running = act().then(() => null, (e: unknown) => e)
        let blocked = 0
        for (let i = 0; i < 200 && !blocked; i++) {
          await new Promise(r => setTimeout(r, 25))
          blocked = await count('SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))', [pid])
        }
        expect(blocked).toBe(1)
        const deletion = await deleter.query('DELETE FROM users WHERE id = $1', [ADA])
          .then(() => deleter.query('COMMIT')).then(() => null, (e: unknown) => e)
        expect([deletion, await running]).toEqual([null, null])
      } finally {
        await deleter.query('ROLLBACK')
        deleter.release()
      }
    }

    it.each(['declineFriendRequest', 'removeFriend'] as const)('%s and the deletion both succeed', async name => {
      const social = await import('@/lib/data/postgres/slices/social')
      await ask(ADA, BEN)
      const id = await pendingId(ADA, BEN)
      await whileDeletingAda(() => social[name](db, id, BEN))
    })

    it('asking someone you once declined, which clears that no, and the deletion both succeed', async () => {
      const { sendFriendRequest } = await import('@/lib/data/postgres/slices/social')
      await declinedOnce()
      await whileDeletingAda(async () => {
        // The account can be gone by the time the request is written: the foreign key then refuses it.
        await sendFriendRequest(db, BEN, CODES[ADA]).catch((e: { code?: string; cause?: { code?: string } }) => {
          if ((e.cause?.code ?? e.code) !== '23503') throw e
        })
      })
    })
  })

  describe('every existing read shows what it showed before', () => {
    it('lists, friend ids, the active-friend check and the feed see no trace of a decline', async () => {
      const social = await import('@/lib/data/postgres/slices/social')
      const { loadFriendFeed } = await import('@/lib/data/postgres/slices/friend-feed')
      const { GET } = await import('@/app/api/friends/route')
      // A real friendship beside the decline, so "nothing" is not the only thing checked.
      await ask(CY, ADA)
      await respond(ADA, await pendingId(CY, ADA), 'accept')
      await declinedOnce()
      // Asking inside the cool-off writes nothing either.
      await ask(ADA, BEN)

      expect(await social.getFriendIds(db, ADA)).toEqual([CY])
      expect(await social.getFriendIds(db, BEN)).toEqual([])
      expect((await social.listFriendships(db, ADA)).map(f => [f.otherUser.id, f.status])).toEqual([[CY, 'accepted']])
      expect(await social.listFriendships(db, BEN)).toEqual([])
      for (const viewer of [ADA, BEN]) {
        as(viewer)
        const body = await (await GET()).json() as { friendships: Array<{ status: string }> }
        expect(body.friendships.filter(f => f.status === 'pending')).toEqual([])
      }
      const pair = await db.execute(sql`SELECT ${social.activeFriendship(sql`${ADA}::uuid`, sql`${BEN}::uuid`)} AS ok`)
      expect((pair.rows[0] as { ok: boolean }).ok).toBe(false)
      const feed = await loadFriendFeed(db, await social.getFriendIds(db, BEN))
      expect(feed.events).toEqual([])
    })
  })
})
