// #4957 — the recipient removing a pending request while something else acts on the same pair: an
// accept, or the sender asking again. Real Postgres and the real slice calls, each on its own
// connection. A further connection holds one lock so that the order the two arrive in is chosen by
// the test, not by timing: both orders are run, and each has one winner.
//
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000f4957'
const BEN = '00000000-0000-4000-8000-0000000f4958'
const ALL = [ADA, BEN]
const CODES: Record<string, string> = { [ADA]: 'TST-A957', [BEN]: 'TST-B957' }

describe.skipIf(!canRun)('a recipient removing a request while the pair is acted on (#4957)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let social: typeof import('@/lib/data/postgres/slices/social')

  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
  const rows = async () => (await pool.query(
    `SELECT requester_id, status FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [ALL])).rows
  const declines = async () => (await pool.query(
    `SELECT requester_id, recipient_id FROM friend_request_declines WHERE requester_id = ANY($1::uuid[])`, [ALL])).rows
  const ADA_DECLINED = [{ requester_id: ADA, recipient_id: BEN }]

  /** ADA's request, waiting on BEN. */
  async function pending() {
    await social.sendFriendRequest(db, ADA, CODES[BEN])
    return (await pool.query(`SELECT id FROM friendships WHERE requester_id = $1`, [ADA])).rows[0].id as string
  }

  type Outcome = { ok: true } | { ok: false; error: { message: string; status?: number; code?: string } }
  const start = (act: () => Promise<unknown>): Promise<Outcome> =>
    act().then(() => ({ ok: true as const }), (error: Extract<Outcome, { ok: false }>['error']) => ({ ok: false as const, error }))

  /**
   * Holds `lock` on a connection of its own while `body` starts the two actors. `queued(n)` waits
   * until n of them are stuck behind it, directly or behind each other.
   */
  async function holding(
    lock: { sql: string; args: unknown[] },
    body: (queued: (n: number) => Promise<void>) => Promise<Array<Promise<Outcome>>>,
  ): Promise<Outcome[]> {
    const gate = await pool.connect()
    let held = true
    try {
      await gate.query('BEGIN')
      const { rows: [{ pid }] } = await gate.query('SELECT pg_backend_pid() AS pid')
      await gate.query(lock.sql, lock.args)
      const queued = async (n: number) => {
        let found = 0
        for (let i = 0; i < 200 && found !== n; i++) {
          await new Promise(r => setTimeout(r, 25))
          found = (await pool.query(
            `WITH RECURSIVE behind(pid) AS (
               SELECT $1::int
               UNION SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid))
             ) SELECT count(*)::int - 1 AS n FROM behind`, [pid])).rows[0].n
        }
        expect(found).toBe(n)
      }
      const running = await body(queued)
      await gate.query('COMMIT')
      held = false
      return await Promise.all(running)
    } finally {
      if (held) await gate.query('ROLLBACK')
      gate.release()
    }
  }

  const pairLock = () => ({ sql: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', args: [social.pairLockKey(ADA, BEN)] })
  const requestRow = (id: string) => ({ sql: 'SELECT id FROM friendships WHERE id = $1 FOR UPDATE', args: [id] })
  const refused = (status: number) => ({ ok: false, error: expect.objectContaining({ status }) })

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    pool = getPool()
    db = getDb()
    social = await import('@/lib/data/postgres/slices/social')
    await wipe()
  })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    await wipe()
    for (const id of ALL) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3, $4)`,
        [id, `concurrency-4957-${id.slice(-4)}@example.com`, `Person ${id.slice(-4)}`, CODES[id]])
    }
  })

  it('delete first, then accept: the delete wins, the accept finds nothing, the no is recorded', async () => {
    const id = await pending()
    const [removed, accepted] = await holding(requestRow(id), async queued => {
      const remove = start(() => social.removeFriend(db, id, BEN))
      await queued(1)
      const accept = start(() => social.acceptFriendRequest(db, id, BEN))
      await queued(2)
      return [remove, accept]
    })
    expect(removed).toEqual({ ok: true })
    expect(accepted).toMatchObject({ ok: false, error: { name: 'NotFoundError' } })
    expect(await rows()).toEqual([])
    expect(await declines()).toEqual(ADA_DECLINED)
  })

  it('accept lands while the delete is in flight: the delete is an unfriend, and no no is recorded', async () => {
    const id = await pending()
    const [removed] = await holding(pairLock(), async queued => {
      const remove = start(() => social.removeFriend(db, id, BEN))
      await queued(1) // it has read the row as pending
      await social.acceptFriendRequest(db, id, BEN)
      return [remove]
    })
    expect(removed).toEqual({ ok: true })
    expect(await rows()).toEqual([])
    expect(await declines()).toEqual([])
  })

  it('accept by asking back, queued ahead of the delete: an unfriend, and no no is recorded', async () => {
    const id = await pending()
    const outcomes = await holding(pairLock(), async queued => {
      const askBack = start(() => social.sendFriendRequest(db, BEN, CODES[ADA]))
      await queued(1)
      const remove = start(() => social.removeFriend(db, id, BEN))
      await queued(2)
      return [askBack, remove]
    })
    expect(outcomes).toEqual([{ ok: true }, { ok: true }])
    expect(await rows()).toEqual([])
    expect(await declines()).toEqual([])
  })

  it.each(['removeFriend', 'declineFriendRequest'] as const)(
    '%s first, then the sender asking again: nothing new is created and one no is recorded', async name => {
      const id = await pending()
      const [deleted, again] = await holding(pairLock(), async queued => {
        const del = start(() => social[name](db, id, BEN))
        await queued(1)
        const ask = start(() => social.sendFriendRequest(db, ADA, CODES[BEN]))
        await queued(2)
        return [del, ask]
      })
      expect(deleted).toEqual({ ok: true })
      expect(again).toEqual(refused(409))
      expect(await rows()).toEqual([])
      expect(await declines()).toEqual(ADA_DECLINED)
    })

  it.each(['removeFriend', 'declineFriendRequest'] as const)(
    'the sender asking again first, then %s: the ask is the duplicate, and one no is recorded', async name => {
      const id = await pending()
      const [again, deleted] = await holding(pairLock(), async queued => {
        const ask = start(() => social.sendFriendRequest(db, ADA, CODES[BEN]))
        await queued(1)
        const del = start(() => social[name](db, id, BEN))
        await queued(2)
        return [ask, del]
      })
      expect(again).toEqual(refused(409))
      expect(deleted).toEqual({ ok: true })
      expect(await rows()).toEqual([])
      expect(await declines()).toEqual(ADA_DECLINED)
    })

  it('a decline overtaken by an accept records nothing and leaves the friendship', async () => {
    const id = await pending()
    const [declined] = await holding(pairLock(), async queued => {
      const decline = start(() => social.declineFriendRequest(db, id, BEN))
      await queued(1)
      await social.acceptFriendRequest(db, id, BEN)
      return [decline]
    })
    expect(declined).toEqual({ ok: true })
    expect(await rows()).toEqual([{ requester_id: ADA, status: 'accepted' }])
    expect(await declines()).toEqual([])
  })
})
