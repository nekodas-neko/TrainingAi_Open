// #4680 — reactions on a friend's personal record or finished session, driven through the real
// routes against a real Postgres.
//
// This is the one write in the app where one account puts a row in front of another's eyes, so the
// boundary is the whole feature: only an accepted friend can react, only to an event the friends
// feed would show them, and only the event's owner and the person who reacted can read it. Nothing
// is mocked except the session (`auth`) and the rate limiter, and every refusal is asserted twice:
// the status, and that no row was written.
//
// Three made-up accounts: two friends (Ada, Ben) and one stranger (Cy).
//
// Runs only against a real local dev Postgres — skips cleanly everywhere else (CI's "Tests" job has
// no DATABASE_URL), like its siblings here.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000fe001'
const BEN = '00000000-0000-4000-8000-0000000fe002'
const CY = '00000000-0000-4000-8000-0000000fe003'
const ALL = [ADA, BEN, CY]
const MISSING = '00000000-0000-4000-8000-0000000fe0ff'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null, limitOk: true } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => state.limitOk }))

const JSON_HEADERS = { 'Content-Type': 'application/json' }

describe.skipIf(!canRun)('friends’ reactions (#4680)', () => {
  let pool: import('pg').Pool
  const ids: Record<string, string> = {}

  const as = (id: string | null) => { state.user = id }
  const post = (body: unknown) =>
    new Request('http://localhost/api/friends/reactions', {
      method: 'POST', headers: JSON_HEADERS, body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  const routes = async () => ({
    root: await import('@/app/api/friends/reactions/route'),
    one: await import('@/app/api/friends/reactions/[id]/route'),
    unseen: await import('@/app/api/friends/reactions/unseen/route'),
    feed: await import('@/app/api/friends/feed/route'),
  })
  const react = async (eventKind: string, eventId: string, kind = 'cheer') => (await routes()).root.POST(post({ eventKind, eventId, kind }))
  const list = async (since?: string) =>
    (await routes()).root.GET(new Request(`http://localhost/api/friends/reactions${since ? `?since=${encodeURIComponent(since)}` : ''}`))
  const unseen = async (since?: string) =>
    (await routes()).unseen.GET(new Request(`http://localhost/api/friends/reactions/unseen${since ? `?since=${encodeURIComponent(since)}` : ''}`))
  const remove = async (id: string) => (await routes()).one.DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ id }) })
  const count = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0].n as number
  const rows = async () => (await pool.query(`SELECT * FROM friend_reactions WHERE from_user_id = ANY($1::uuid[]) ORDER BY created_at`, [ALL])).rows

  async function befriend(a: string, b: string, status = 'accepted') {
    await pool.query(
      `DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [a, b])
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, $3)`, [a, b, status])
  }
  async function seedPr(userId: string, exercise: string, achievedAt: Date) {
    const { rows: r } = await pool.query(
      `INSERT INTO personal_records (user_id, exercise_name, estimated_1rm, achieved_at) VALUES ($1, $2, 100, $3) RETURNING id`,
      [userId, exercise, achievedAt])
    return r[0].id as string
  }
  async function seedSession(userId: string, startedAt: Date, completed = true) {
    const { rows: r } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Made-up session', $2, $3) RETURNING id`,
      [userId, startedAt, completed ? new Date(startedAt.getTime() + 3_600_000) : null])
    return r[0].id as string
  }
  async function wipe() {
    // Users cascade to friendships, reactions, records and sessions.
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
    const names: Record<string, string> = { [ADA]: 'Ada Test', [BEN]: 'Ben Test', [CY]: 'Cy Test' }
    for (const id of ALL) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3, $4)`,
        [id, `reactions-${id.slice(-2)}@example.com`, names[id], `TST-R${id.slice(-2)}`])
    }
  })

  afterAll(async () => {
    if (canRun) await wipe()
  })

  beforeEach(async () => {
    state.limitOk = true
    as(null)
    await pool.query(`DELETE FROM friend_reactions WHERE from_user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM personal_records WHERE user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [ALL])
    await befriend(ADA, BEN)
    ids.benPr = await seedPr(BEN, 'Test Squat', new Date())
    ids.benSession = await seedSession(BEN, new Date(Date.now() - 86_400_000))
    ids.adaPr = await seedPr(ADA, 'Test Press', new Date())
    ids.cyPr = await seedPr(CY, 'Test Row', new Date())
  })

  it('the feed names each event by the row it comes from', async () => {
    as(ADA)
    const body = await (await (await routes()).feed.GET()).json()
    const pr = body.events.find((e: { eventKind: string }) => e.eventKind === 'pr')
    const session = body.events.find((e: { eventKind: string }) => e.eventKind === 'session')
    expect(pr.eventId).toBe(ids.benPr)
    expect(session.eventId).toBe(ids.benSession)
    expect(JSON.stringify(body)).not.toContain(ids.cyPr)
  })

  describe('an add racing a remove of the same cheer (#4689)', () => {
    it('50 rounds: no 500, only 200/201/404 answers, and the stored row agrees with what the list shows', async () => {
      as(ADA)
      const { one } = await routes()
      const first = await react('pr', ids.benPr)
      expect(first.status).toBe(201)
      let reactionId = (await first.json()).reaction.id as string
      const seen = new Set<number>()
      for (let round = 0; round < 50; round++) {
        const [added, removed] = await Promise.all([
          react('pr', ids.benPr),
          one.DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ id: reactionId }) }),
        ])
        seen.add(added.status)
        for (const res of [added, removed]) {
          expect(res.status, `round ${round}`).toBeLessThan(500)
          expect(res.headers.get('Cache-Control')).toBe('private, no-store')
        }
        expect([200, 201, 404]).toContain(added.status)
        expect([200, 404]).toContain(removed.status)
        // One row per cheer, always: a revive reuses it.
        const stored = await rows()
        expect(stored).toHaveLength(1)
        reactionId = stored[0].id
        const listed = (await (await list()).json()).reactions as { id: string }[]
        expect(listed.map(r => r.id)).toEqual(stored[0].deleted_at === null ? [reactionId] : [])
      }
      expect(seen.size).toBeGreaterThan(0)
    })
  })

  describe('reacting', () => {
    it('a friend reacts to a record and to a session: 201, one row each, owned by the right accounts', async () => {
      as(ADA)
      const pr = await react('pr', ids.benPr)
      expect(pr.status).toBe(201)
      expect(pr.headers.get('Cache-Control')).toBe('private, no-store')
      expect((await pr.json()).reaction).toMatchObject({ eventKind: 'pr', eventId: ids.benPr, kind: 'cheer' })
      expect((await react('session', ids.benSession, 'strong')).status).toBe(201)
      const stored = await rows()
      expect(stored).toHaveLength(2)
      expect(stored.every(r => r.from_user_id === ADA && r.to_user_id === BEN && r.deleted_at === null)).toBe(true)
    })

    it('the same reaction twice is one row, answered 200', async () => {
      as(ADA)
      expect((await react('pr', ids.benPr)).status).toBe(201)
      const again = await react('pr', ids.benPr)
      expect(again.status).toBe(200)
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE event_id = $1`, [ids.benPr])).toBe(1)
      // A different kind on the same event is its own reaction.
      expect((await react('pr', ids.benPr, 'fire')).status).toBe(201)
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE event_id = $1`, [ids.benPr])).toBe(2)
    })

    it('a body naming another user is refused: the owner is never taken from the request', async () => {
      as(ADA)
      const out = await (await routes()).root.POST(post({ eventKind: 'pr', eventId: ids.benPr, kind: 'cheer', toUserId: CY }))
      expect(out.status).toBe(400)
      expect(await rows()).toHaveLength(0)
    })

    it('refuses a bad body: unknown kind, non-uuid id, empty, not JSON, oversized', async () => {
      as(ADA)
      const { root } = await routes()
      expect((await react('pr', ids.benPr, 'thumbs')).status).toBe(400)
      expect((await react('pr', 'not-a-uuid')).status).toBe(400)
      expect((await react('workout', ids.benPr)).status).toBe(400)
      expect((await root.POST(post({}))).status).toBe(400)
      expect((await root.POST(post('{not json'))).status).toBe(400)
      expect((await root.POST(post(JSON.stringify({ eventKind: 'pr', eventId: ids.benPr, kind: 'cheer', pad: 'x'.repeat(4000) })))).status).toBe(413)
      expect(await rows()).toHaveLength(0)
    })

    it('needs a session, and every answer says private, no-store', async () => {
      as(null)
      for (const res of [await react('pr', ids.benPr), await list(), await unseen(), await remove(ids.benPr)]) {
        expect(res.status).toBe(401)
        expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      }
      as(ADA)
      state.limitOk = false
      for (const res of [await react('pr', ids.benPr), await list(), await unseen(), await remove(ids.benPr)]) {
        expect(res.status).toBe(429)
        expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      }
      expect(await rows()).toHaveLength(0)
    })
  })

  describe('who can react: the same 404 for every refusal, and no row written', () => {
    it('a stranger cannot react to a friend’s event', async () => {
      as(CY)
      const res = await react('pr', ids.benPr)
      expect(res.status).toBe(404)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await rows()).toHaveLength(0)
    })

    it('a pending request is not a friendship', async () => {
      await befriend(ADA, BEN, 'pending')
      as(ADA)
      expect((await react('pr', ids.benPr)).status).toBe(404)
      expect(await rows()).toHaveLength(0)
    })

    it('after unfriending, reacting is 404', async () => {
      as(ADA)
      expect((await react('pr', ids.benPr)).status).toBe(201)
      await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[])`, [ALL])
      expect((await react('session', ids.benSession)).status).toBe(404)
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE event_id = $1`, [ids.benSession])).toBe(0)
    })

    it('an event that is not the friend’s, an event of your own, and an id that does not exist are all 404', async () => {
      await befriend(ADA, CY)
      as(ADA)
      // Once Cy is a friend, Cy's record is reactable.
      expect((await react('pr', ids.cyPr)).status).toBe(201)
      // Your own record is never in your own feed.
      expect((await react('pr', ids.adaPr)).status).toBe(404)
      expect((await react('pr', MISSING)).status).toBe(404)
      // A record id offered as a session, and a session id offered as a record, name nothing.
      expect((await react('session', ids.benPr)).status).toBe(404)
      expect((await react('pr', ids.benSession)).status).toBe(404)
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE from_user_id = $1 AND event_id = ANY($2::uuid[])`, [ADA, [ids.adaPr, ids.benSession, ids.benPr]])).toBe(0)
    })

    it('an event the feed would not show is 404: a deleted session, an unfinished one, and one past the window', async () => {
      const deleted = await seedSession(BEN, new Date(Date.now() - 2 * 86_400_000))
      await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = $1`, [deleted])
      const unfinished = await seedSession(BEN, new Date(Date.now() - 3 * 86_400_000), false)
      // Fifty newer records push the oldest one out of the feed's window, exactly as the feed does.
      const oldPr = await seedPr(BEN, 'Test Old Lift', new Date(Date.now() - 400 * 86_400_000))
      for (let i = 0; i < 50; i++) await seedPr(BEN, `Test Lift ${i}`, new Date(Date.now() - i * 1000))
      as(ADA)
      const feed = await (await (await routes()).feed.GET()).json()
      expect(JSON.stringify(feed)).not.toContain(oldPr)
      expect((await react('session', deleted)).status).toBe(404)
      expect((await react('session', unfinished)).status).toBe(404)
      expect((await react('pr', oldPr)).status).toBe(404)
      expect(await rows()).toHaveLength(0)
    })
  })

  describe('taking a reaction back', () => {
    it('removing your own is a tombstone; a second remove is 404; reacting again revives the same row', async () => {
      as(ADA)
      const made = await (await react('pr', ids.benPr)).json()
      const gone = await remove(made.reaction.id)
      expect(gone.status).toBe(200)
      expect((await rows())[0].deleted_at).not.toBeNull()
      expect((await remove(made.reaction.id)).status).toBe(404)
      const again = await react('pr', ids.benPr)
      expect(again.status).toBe(201)
      expect((await again.json()).reaction.id).toBe(made.reaction.id)
      expect(await rows()).toHaveLength(1)
      expect((await rows())[0].deleted_at).toBeNull()
    })

    it('reacting again after a removal keeps the original time, so the owner’s unseen count does not rise twice (#4685)', async () => {
      as(ADA)
      const made = await (await react('pr', ids.benPr)).json()
      const firstAt = (await rows())[0].created_at as Date
      await new Promise(resolve => setTimeout(resolve, 20))
      await remove(made.reaction.id)
      const again = await react('pr', ids.benPr)
      expect(again.status).toBe(201)
      expect((await again.json()).reaction.createdAt).toBe(firstAt.toISOString())
      expect((await rows())[0].created_at).toEqual(firstAt)
      // The owner read the count right after the first cheer; the revive is not newer than that.
      as(BEN)
      expect((await (await unseen(new Date(firstAt.getTime() + 1).toISOString())).json()).count).toBe(0)
    })

    it('the unseen count carries its own asOf, so a cheer made just after the count is counted on the next visit (#4851)', async () => {
      as(BEN)
      const first = await (await unseen()).json()
      expect(first.count).toBe(0)
      expect(new Date(first.asOf).toISOString()).toBe(first.asOf)
      // A cheer lands after that read, before the next one. The cursor is the count's own asOf, not another read's.
      as(ADA)
      await react('pr', ids.benPr)
      as(BEN)
      const next = await (await unseen(first.asOf)).json()
      expect(next.count).toBe(1)
      // And once that visit's cursor is used, the same cheer is not counted again.
      expect((await (await unseen(next.asOf)).json()).count).toBe(0)
    })

    it('nobody can remove someone else’s reaction, and a malformed id is 404', async () => {
      as(ADA)
      const made = await (await react('pr', ids.benPr)).json()
      for (const user of [BEN, CY]) {
        as(user)
        expect((await remove(made.reaction.id)).status).toBe(404)
      }
      as(ADA)
      expect((await remove('not-a-uuid')).status).toBe(404)
      expect((await rows())[0].deleted_at).toBeNull()
    })
  })

  describe('who reads what', () => {
    it('the owner and the reactor each see it, with the other’s name; a stranger sees nothing', async () => {
      as(ADA)
      await react('pr', ids.benPr)
      const mine = await (await list()).json()
      expect(mine.reactions).toHaveLength(1)
      expect(mine.reactions[0]).toMatchObject({ direction: 'given', otherUserId: BEN, otherName: 'Ben Test', event: { exerciseName: 'Test Squat' } })
      as(BEN)
      const theirs = await (await list()).json()
      expect(theirs.reactions).toHaveLength(1)
      expect(theirs.reactions[0]).toMatchObject({ direction: 'received', otherUserId: ADA, otherName: 'Ada Test', event: { exerciseName: 'Test Squat' } })
      expect((await (await unseen()).json()).count).toBe(1)
      // The reactor has none on their own events.
      as(ADA)
      expect((await (await unseen()).json()).count).toBe(0)
      // Cy is friends with both, and still reads neither side.
      await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted'), ($1, $3, 'accepted')`, [CY, ADA, BEN])
      as(CY)
      expect((await (await list()).json()).reactions).toEqual([])
      expect((await (await unseen()).json()).count).toBe(0)
    })

    it('unfriending hides earlier reactions from both sides, and a new friendship does not bring them back (#4942)', async () => {
      as(ADA)
      await react('session', ids.benSession)
      await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[])`, [ALL])
      for (const user of [ADA, BEN]) {
        as(user)
        expect((await (await list()).json()).reactions).toEqual([])
        expect((await (await unseen()).json()).count).toBe(0)
      }
      // The row is still there (a tombstone-free hide); #4942: a later friendship starts clean, so it stays hidden.
      expect(await rows()).toHaveLength(1)
      await new Promise(r => setTimeout(r, 20))
      await befriend(ADA, BEN)
      for (const user of [ADA, BEN]) {
        as(user)
        expect((await (await list()).json()).reactions).toEqual([])
      }
    })

    it('a removed reaction, and one on an event that has gone, are not listed', async () => {
      as(ADA)
      const a = await (await react('pr', ids.benPr)).json()
      await react('session', ids.benSession)
      await remove(a.reaction.id)
      await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = $1`, [ids.benSession])
      expect((await (await list()).json()).reactions).toEqual([])
      as(BEN)
      expect((await (await unseen()).json()).count).toBe(0)
    })

    it('since is a cursor: only reactions after it, and a bad one is 400', async () => {
      as(ADA)
      await react('pr', ids.benPr)
      // `asOf` is the read's clock cut to milliseconds, and `created_at` keeps microseconds, so a
      // reaction made in the same millisecond as the read is shown again (the safe side: a repeat,
      // never a miss). Put this one a second back so a fast runner cannot land both in one millisecond.
      await pool.query(`UPDATE friend_reactions SET created_at = created_at - interval '1 second' WHERE event_id = $1`, [ids.benPr])
      // The friendship is as old as the reaction was made to look (a reaction before the friendship is hidden, #4942).
      await pool.query(`UPDATE friendships SET updated_at = updated_at - interval '1 minute'`)
      as(BEN)
      const first = await (await list()).json()
      expect(first.reactions).toHaveLength(1)
      expect((await (await list(first.asOf)).json()).reactions).toEqual([])
      expect((await (await unseen(first.asOf)).json()).count).toBe(0)
      as(ADA)
      await react('session', ids.benSession)
      as(BEN)
      const after = await (await list(first.asOf)).json()
      expect(after.reactions).toHaveLength(1)
      expect(after.reactions[0].eventKind).toBe('session')
      expect((await (await unseen(first.asOf)).json()).count).toBe(1)
      expect((await list('yesterday')).status).toBe(400)
      expect((await unseen('1')).status).toBe(400)
    })
  })

  describe('deleting an account', () => {
    it('removes its reactions in both directions and leaves the other account’s other data', async () => {
      await befriend(ADA, CY)
      as(ADA)
      await react('pr', ids.benPr)
      await react('pr', ids.cyPr)
      as(BEN)
      // Ben reacts to Ada's record: Ada is the owner this time.
      expect((await react('pr', ids.adaPr)).status).toBe(201)
      expect(await rows()).toHaveLength(3)
      const { getRepositoryAsync } = await import('@/lib/data')
      await (await getRepositoryAsync()).deleteAccount(ADA)
      // Given by Ada (two) and received by Ada (one): all gone.
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE from_user_id = $1 OR to_user_id = $1`, [ADA])).toBe(0)
      expect(await count(`SELECT count(*)::int AS n FROM friend_reactions WHERE from_user_id = ANY($1::uuid[]) OR to_user_id = ANY($1::uuid[])`, [ALL])).toBe(0)
      // Ben and Cy are still there, with their records.
      expect(await count(`SELECT count(*)::int AS n FROM users WHERE id = ANY($1::uuid[])`, [[BEN, CY]])).toBe(2)
      expect(await count(`SELECT count(*)::int AS n FROM personal_records WHERE id = ANY($1::uuid[])`, [[ids.benPr, ids.cyPr]])).toBe(2)
    })
  })
})
