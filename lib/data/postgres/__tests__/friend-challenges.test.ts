// #4694 — a 7-day challenge between friends, driven through the real routes against a real Postgres.
//
// The boundary is the feature: only accepted friends can be invited, only an accepted member can read a
// scoreboard, a member sees only people who are still their friends, and every figure is worked out
// from finished workouts on the server in each member's own timezone. Nothing is mocked except the
// session (`auth`) and the rate limiter. Each refusal is asserted twice: the status, and that no row
// was written.
//
// Four made-up accounts: Ada (Brisbane), Ben (Los Angeles) and Cal (Brisbane) are friends; Dee, a
// stranger, is nobody's friend.
//
// Runs only against a real local dev Postgres — skips cleanly everywhere else (CI's "Tests" job has
// no DATABASE_URL), like its siblings here.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000fc001'
const BEN = '00000000-0000-4000-8000-0000000fc002'
const CAL = '00000000-0000-4000-8000-0000000fc003'
const DEE = '00000000-0000-4000-8000-0000000fc004'
const ALL = [ADA, BEN, CAL, DEE]
// Twelve more made-up accounts, all friends of Ben, for the invite-cap tests.
const CROWD = Array.from({ length: 12 }, (_, i) => `00000000-0000-4000-8000-0000000fc1${String(i).padStart(2, '0')}`)
const MISSING = '00000000-0000-4000-8000-0000000fc0ff'
const LA = 'America/Los_Angeles'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null, limitOk: true } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => state.limitOk }))

const JSON_HEADERS = { 'Content-Type': 'application/json' }

describe.skipIf(!canRun)('friends’ challenges (#4694)', () => {
  let pool: import('pg').Pool

  const as = (id: string | null) => { state.user = id }
  const routes = async () => ({
    root: await import('@/app/api/friends/challenges/route'),
    accept: await import('@/app/api/friends/challenges/[id]/accept/route'),
    decline: await import('@/app/api/friends/challenges/[id]/decline/route'),
    leave: await import('@/app/api/friends/challenges/[id]/leave/route'),
    cancel: await import('@/app/api/friends/challenges/[id]/cancel/route'),
  })
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const req = (body?: unknown) => new Request('http://localhost/x', {
    method: 'POST', headers: JSON_HEADERS, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const create = async (metric: string, inviteeIds: string[]) => (await routes()).root.POST(req({ metric, inviteeIds }))
  const list = async () => (await (await routes()).root.GET(new Request('http://localhost/api/friends/challenges'))).json()
  const board = async (id: string) => (await routes()).root.GET(new Request(`http://localhost/api/friends/challenges?id=${encodeURIComponent(id)}`))
  const act = async (verb: 'accept' | 'decline' | 'leave' | 'cancel', id: string) => (await routes())[verb].POST(req(), ctx(id))
  const count = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0].n as number
  const memberRows = async () => (await pool.query(
    `SELECT * FROM friend_challenge_members WHERE user_id = ANY($1::uuid[]) ORDER BY slot`, [ALL])).rows

  async function befriend(a: string, b: string, status = 'accepted') {
    await pool.query(
      `DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [a, b])
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, $3)`, [a, b, status])
  }
  async function newChallenge(creator: string, metric: string, invitees: string[]): Promise<string> {
    as(creator)
    const res = await create(metric, invitees)
    expect(res.status).toBe(201)
    return (await res.json()).id as string
  }
  /** A finished session starting `minutes` after local midnight of `day` in `tz`. */
  async function seedSession(userId: string, day: string, tz: string, minutes: number, opts: { done?: boolean; deleted?: boolean; volumes?: Array<{ v: number; deleted?: boolean }> } = {}) {
    const { rows: [s] } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, deleted_at)
       VALUES ($1, 'Made-up session',
         ($2::date::timestamp AT TIME ZONE $3) + ($4 || ' minutes')::interval,
         CASE WHEN $5 THEN ($2::date::timestamp AT TIME ZONE $3) + ($4 || ' minutes')::interval + interval '1 hour' END,
         CASE WHEN $6 THEN now() END)
       RETURNING id`, [userId, day, tz, String(minutes), opts.done !== false, opts.deleted === true])
    // A real session has at least one live lift; pass `volumes: []` for an empty one.
    for (const [i, l] of (opts.volumes ?? [{ v: 100 }]).entries()) {
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, logged_at, deleted_at)
         VALUES ($1, $2, $3, now(), CASE WHEN $4 THEN now() END)`, [s.id, `Made-up lift ${i}`, l.v, l.deleted === true])
    }
    return s.id as string
  }
  const shift = async (day: string, days: number) =>
    (await pool.query(`SELECT to_char($1::date + $2::int, 'YYYY-MM-DD') AS d`, [day, days])).rows[0].d as string
  const dates = async (id: string) =>
    (await pool.query(`SELECT to_char(starts_on, 'YYYY-MM-DD') AS s, to_char(ends_on, 'YYYY-MM-DD') AS e FROM friend_challenges WHERE id = $1`, [id])).rows[0] as { s: string; e: string }
  const scoreOf = (b: { rows: Array<{ userId: string; score: number | null }> }, user: string) => b.rows.find(r => r.userId === user)?.score

  async function wipe() {
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[...ALL, ...CROWD]])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
    const spec: Array<[string, string, string]> = [[ADA, 'Ada Test', 'Australia/Brisbane'], [BEN, 'Ben Test', LA], [CAL, 'Cal Test', 'Australia/Brisbane'], [DEE, 'Dee Test', 'Australia/Brisbane']]
    for (const [id, name, tz] of spec) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', $3, true, $4, $5)`,
        [id, `challenges-${id.slice(-2)}@example.com`, tz, name, `TST-C${id.slice(-2)}`])
    }
  })

  afterAll(async () => {
    if (canRun) await wipe()
  })

  beforeEach(async () => {
    state.limitOk = true
    as(null)
    await pool.query(`DELETE FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [[...ALL, ...CROWD]])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [ALL])
    await befriend(ADA, BEN)
    await befriend(ADA, CAL)
    await befriend(BEN, CAL)
  })

  describe('creating', () => {
    it('makes a seven-day challenge in the creator’s own days, with the creator in and friends invited', async () => {
      as(ADA)
      const res = await create('sessions', [BEN, CAL])
      expect(res.status).toBe(201)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      const id = (await res.json()).id as string
      const { rows: [c] } = await pool.query(
        `SELECT creator_id, metric, mode, status, ends_on - starts_on AS span,
                starts_on = (now() AT TIME ZONE 'Australia/Brisbane')::date AS today
         FROM friend_challenges WHERE id = $1`, [id])
      expect(c).toMatchObject({ creator_id: ADA, metric: 'sessions', mode: 'versus', status: 'active', span: 6, today: true })
      const rows = await memberRows()
      expect(rows.map(r => [r.user_id, r.state, r.slot])).toEqual([[ADA, 'accepted', 1], [BEN, 'invited', 2], [CAL, 'invited', 3]].sort((a, b) => (a[2] as number) - (b[2] as number)))
      expect(rows.find(r => r.user_id === ADA).timezone).toBe('Australia/Brisbane')
      expect(rows.find(r => r.user_id === BEN).timezone).toBeNull()
    })

    it('an invite to a stranger is the same 404 as any refusal, and nothing is written', async () => {
      as(ADA)
      const res = await create('volume', [DEE])
      expect(res.status).toBe(404)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [ALL])).toBe(0)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE user_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })

    it('one stranger among real friends refuses the whole challenge', async () => {
      as(ADA)
      expect((await create('sessions', [BEN, DEE])).status).toBe(404)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE user_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })

    it('a pending friend request, an unknown id and yourself are refused the same way', async () => {
      await befriend(ADA, DEE, 'pending')
      as(ADA)
      expect((await create('sessions', [DEE])).status).toBe(404)
      expect((await create('sessions', [MISSING])).status).toBe(404)
      expect((await create('sessions', [ADA])).status).toBe(404)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })

    it('refuses a bad body: unknown key, unknown metric, nobody, five invitees, a repeat', async () => {
      as(ADA)
      const r = await routes()
      const post = (b: unknown) => r.root.POST(req(b))
      expect((await post({ metric: 'sessions', inviteeIds: [BEN], score: 9 })).status).toBe(400)
      expect((await post({ metric: 'steps', inviteeIds: [BEN] })).status).toBe(400)
      expect((await post({ metric: 'sessions', inviteeIds: [] })).status).toBe(400)
      expect((await post({ metric: 'sessions', inviteeIds: [BEN, CAL, DEE, MISSING, ADA] })).status).toBe(400)
      expect((await post({ metric: 'sessions', inviteeIds: [BEN, BEN] })).status).toBe(400)
      expect((await post({ metric: 'sessions', inviteeIds: ['nope'] })).status).toBe(400)
      expect((await post('{nope')).status).toBe(400)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })

    it('needs a session and answers the rate limit', async () => {
      as(null)
      expect((await create('sessions', [BEN])).status).toBe(401)
      as(ADA)
      state.limitOk = false
      expect((await create('sessions', [BEN])).status).toBe(429)
      expect((await (await routes()).root.GET(new Request('http://localhost/api/friends/challenges'))).status).toBe(429)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [ALL])).toBe(0)
    })

    it('caps how many a person can have running', async () => {
      as(ADA)
      for (let i = 0; i < 5; i++) {
        expect((await create('sessions', [BEN])).status).toBe(201)
        // Past the minute in which the same send is one challenge (#5083).
        await pool.query(`UPDATE friend_challenges SET created_at = created_at - interval '2 minutes' WHERE creator_id = $1`, [ADA])
      }
      const sixth = await create('sessions', [BEN])
      expect(sixth.status).toBe(409)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).toBe(5)
    })

    it('the cap holds under 12 simultaneous creates, round after round', async () => {
      as(ADA)
      for (let round = 0; round < 50; round++) {
        await pool.query(`DELETE FROM friend_challenges WHERE creator_id = $1`, [ADA])
        // Twelve different challenges: the same one twelve times is answered as one (#5083).
        const results = await Promise.all(Array.from({ length: 12 }, async (_, i) =>
          (await routes()).root.POST(req({ metric: 'sessions', mode: 'team', target: i + 1, inviteeIds: [BEN] }))))
        const made = results.filter(r => r.status === 201).length
        expect(made).toBe(5)
        expect(results.filter(r => r.status === 409).length).toBe(7)
        expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).toBe(5)
      }
    }, 120_000)

    it('the database itself holds five members, seven days and the fixed vocabularies', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      const bad = async (sql: string, args: unknown[]) => { await expect(pool.query(sql, args)).rejects.toThrow() }
      await bad(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot) VALUES ($1, $2, 6)`, [id, CAL])
      await bad(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot) VALUES ($1, $2, 2)`, [id, CAL])
      await bad(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot) VALUES ($1, $2, 4)`, [id, BEN])
      await bad(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state) VALUES ($1, $2, 4, 'maybe')`, [id, CAL])
      await bad(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state) VALUES ($1, $2, 4, 'accepted')`, [id, CAL])
      await bad(`UPDATE friend_challenges SET ends_on = ends_on + 1 WHERE id = $1`, [id])
      await bad(`UPDATE friend_challenges SET metric = 'steps' WHERE id = $1`, [id])
      await bad(`UPDATE friend_challenges SET mode = 'team' WHERE id = $1`, [id])
    })
  })

  describe('answering an invite', () => {
    it('accept puts the person on the scoreboard and records their timezone; a second accept is a 404', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN)
      expect((await act('accept', id)).status).toBe(200)
      const ben = (await memberRows()).find(r => r.user_id === BEN)
      expect(ben).toMatchObject({ state: 'accepted', timezone: LA })
      expect(ben.responded_at).not.toBeNull()
      expect((await act('accept', id)).status).toBe(404)
      const b = await (await board(id)).json()
      expect(b.rows.map((r: { userId: string; state: string }) => [r.userId, r.state]).sort()).toEqual([[ADA, 'accepted'], [BEN, 'accepted'], [CAL, 'invited']].sort())
    })

    it('decline takes the person out of every read, and they cannot accept afterwards', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN)
      expect((await act('decline', id)).status).toBe(200)
      expect((await list()).challenges).toEqual([])
      expect((await board(id)).status).toBe(404)
      expect((await act('accept', id)).status).toBe(404)
      as(ADA)
      const b = await (await board(id)).json()
      expect(b.rows.map((r: { userId: string }) => r.userId).sort()).toEqual([ADA, CAL].sort())
    })

    it('leave removes an accepted member from the scoreboard; an invited or stranger cannot leave', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN)
      await act('accept', id)
      expect((await act('leave', id)).status).toBe(200)
      expect((await board(id)).status).toBe(404)
      expect((await act('leave', id)).status).toBe(404)
      as(CAL)
      expect((await act('leave', id)).status).toBe(404) // still only invited
      as(DEE)
      expect((await act('leave', id)).status).toBe(404)
      as(ADA)
      const b = await (await board(id)).json()
      expect(b.rows.map((r: { userId: string }) => r.userId).sort()).toEqual([ADA, CAL].sort())
    })

    it('a stranger cannot accept or decline someone else’s invite, and nothing changes', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      as(DEE)
      expect((await act('accept', id)).status).toBe(404)
      expect((await act('decline', id)).status).toBe(404)
      expect((await memberRows()).find(r => r.user_id === BEN)).toMatchObject({ state: 'invited' })
    })

    it('an invite from someone who was unfriended is not shown and cannot be accepted', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [ADA, BEN])
      as(BEN)
      expect((await list()).challenges).toEqual([])
      expect((await act('accept', id)).status).toBe(404)
    })

    it('an invite to a challenge that is over cannot be accepted', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 10, ends_on = ends_on - 10 WHERE id = $1`, [id])
      as(BEN)
      expect((await act('accept', id)).status).toBe(404)
      expect((await list()).challenges).toEqual([])
    })

    it('non-uuid ids are a 404 and a bad session is a 401', async () => {
      as(ADA)
      expect((await act('accept', 'nope')).status).toBe(404)
      expect((await board('nope')).status).toBe(404)
      as(null)
      expect((await act('accept', MISSING)).status).toBe(401)
      expect((await board(MISSING)).status).toBe(401)
    })
  })

  describe('the list', () => {
    it('shows an invite to the invitee and the challenge to its members, with finished ones after', async () => {
      const id = await newChallenge(ADA, 'volume', [BEN])
      as(BEN)
      let l = await list()
      expect(l.challenges).toHaveLength(1)
      expect(l.challenges[0]).toMatchObject({ id, metric: 'volume', myState: 'invited', creatorId: ADA, creatorName: 'Ada Test', isCreator: false, finished: false, memberCount: 2 })
      expect(l.asOf).toMatch(/Z$/)
      await act('accept', id)
      as(ADA)
      l = await list()
      expect(l.challenges[0]).toMatchObject({ id, myState: 'accepted', isCreator: true })
      // ends in the past (by Ada's calendar): finished, still listed for an accepted member
      await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 10, ends_on = ends_on - 10 WHERE id = $1`, [id])
      l = await list()
      expect(l.challenges[0]).toMatchObject({ id, finished: true })
      as(DEE)
      expect((await list()).challenges).toEqual([])
    })

    it('keeps only the last five finished challenges', async () => {
      for (let i = 0; i < 7; i++) {
        const { rows: [c] } = await pool.query(
          `INSERT INTO friend_challenges (creator_id, metric, starts_on, ends_on)
           VALUES ($1, 'sessions', current_date - 60 - $2::int, current_date - 54 - $2::int) RETURNING id`, [ADA, i])
        await pool.query(
          `INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state, timezone) VALUES ($1, $2, 1, 'accepted', 'Australia/Brisbane')`, [c.id, ADA])
      }
      as(ADA)
      const done = (await list()).challenges.filter((c: { finished: boolean }) => c.finished)
      expect(done).toHaveLength(5)
      // newest first: the two oldest are the ones left out
      expect(done.map((c: { endsOn: string }) => c.endsOn)).toEqual([...done.map((c: { endsOn: string }) => c.endsOn)].sort().reverse())
    })
  })

  describe('who can read a scoreboard', () => {
    it('a stranger, an invitee who has not accepted and a missing id all get the same 404', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      const answers: Array<[number, unknown]> = []
      for (const [user, cid] of [[DEE, id], [BEN, id], [ADA, MISSING]] as const) {
        as(user)
        const res = await board(cid)
        expect(res.headers.get('Cache-Control')).toBe('private, no-store')
        answers.push([res.status, await res.json()])
      }
      expect(answers.every(a => a[0] === 404)).toBe(true)
      expect(new Set(answers.map(a => JSON.stringify(a[1]))).size).toBe(1)
    })

    it('shows each person only the one figure, the names and nothing else', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await seedSession(ADA, s, 'Australia/Brisbane', 600)
      as(BEN)
      const b = await (await board(id)).json()
      expect(Object.keys(b).sort()).toEqual(['asOf', 'challenge', 'rows'])
      for (const r of b.rows) expect(Object.keys(r).sort()).toEqual(['isMe', 'name', 'rank', 'score', 'state', 'userId'])
      expect(b.rows.find((r: { isMe: boolean }) => r.isMe).userId).toBe(BEN)
    })
  })

  describe('scores come from finished workouts on the server', () => {
    it('counts sessions by each member’s own local date, across two time zones', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN); await act('accept', id)
      as(CAL); await act('accept', id)
      const { s, e } = await dates(id)
      const before = await shift(s, -1)
      const after = await shift(e, 1)
      // Ada (Brisbane): one on the first day, one on the last, one the day before, one the day after.
      await seedSession(ADA, s, 'Australia/Brisbane', 5)
      await seedSession(ADA, e, 'Australia/Brisbane', 23 * 60 + 50)
      await seedSession(ADA, before, 'Australia/Brisbane', 23 * 60 + 55)
      await seedSession(ADA, after, 'Australia/Brisbane', 5)
      // Ben (Los Angeles): five minutes past local midnight on the first day counts; five minutes
      // before it (the previous local evening) and five minutes past local midnight after the last do not.
      await seedSession(BEN, s, LA, 5)
      await seedSession(BEN, before, LA, 24 * 60 - 5)
      await seedSession(BEN, after, LA, 5)
      await seedSession(BEN, e, LA, 12 * 60)
      await seedSession(BEN, e, LA, 13 * 60)
      // Cal: three that count, plus noise that must not: unfinished, deleted.
      for (const m of [60, 120, 180]) await seedSession(CAL, await shift(s, 2), 'Australia/Brisbane', m)
      await seedSession(CAL, s, 'Australia/Brisbane', 300, { done: false })
      await seedSession(CAL, s, 'Australia/Brisbane', 360, { deleted: true })
      // The stranger's sessions never appear.
      await seedSession(DEE, s, 'Australia/Brisbane', 60)

      as(ADA)
      const b = await (await board(id)).json()
      expect(scoreOf(b, ADA)).toBe(2)
      expect(scoreOf(b, BEN)).toBe(3)
      expect(scoreOf(b, CAL)).toBe(3)
      expect(b.rows.find((r: { userId: string }) => r.userId === DEE)).toBeUndefined()
      // Highest first; a tie shares a rank.
      expect(b.rows.map((r: { rank: number }) => r.rank)).toEqual([1, 1, 3])
    })

    it('sums the volume the app already sums for a session: live exercise logs of finished, live workouts', async () => {
      const id = await newChallenge(ADA, 'volume', [BEN])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await seedSession(ADA, s, 'Australia/Brisbane', 60, { volumes: [{ v: 1000 }, { v: 250.5 }, { v: 99999, deleted: true }] })
      await seedSession(ADA, s, 'Australia/Brisbane', 120, { volumes: [{ v: 500 }] })
      await seedSession(ADA, s, 'Australia/Brisbane', 180, { deleted: true, volumes: [{ v: 7777 }] })
      await seedSession(ADA, s, 'Australia/Brisbane', 240, { done: false, volumes: [{ v: 5555 }] })
      await seedSession(BEN, s, LA, 60, { volumes: [{ v: 300 }] })
      as(ADA)
      const b = await (await board(id)).json()
      expect(scoreOf(b, ADA)).toBe(1750.5)
      expect(scoreOf(b, BEN)).toBe(300)
      expect(b.rows[0].userId).toBe(ADA)
    })

    it('a finished session with no live exercise log is not a session', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      const { s } = await dates(id)
      await seedSession(ADA, s, 'Australia/Brisbane', 60, { volumes: [{ v: 100 }] })
      await seedSession(ADA, s, 'Australia/Brisbane', 120, { volumes: [] }) // finished, no exercises
      await seedSession(ADA, s, 'Australia/Brisbane', 180, { volumes: [{ v: 100, deleted: true }] }) // only a deleted exercise
      as(ADA)
      expect(scoreOf(await (await board(id)).json(), ADA)).toBe(1)
    })

    it('an invited person has no figure yet, and nothing a phone sends can move one', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      const { s } = await dates(id)
      await seedSession(BEN, s, LA, 60) // before accepting: not in the table of scored members
      as(ADA)
      const b = await (await board(id)).json()
      const ben = b.rows.find((r: { userId: string }) => r.userId === BEN)
      expect(ben).toMatchObject({ state: 'invited', score: null, rank: null })
      // A body that carries a score is refused outright.
      const res = await (await routes()).root.POST(req({ metric: 'sessions', inviteeIds: [BEN], scores: { [ADA]: 99 } }))
      expect(res.status).toBe(400)
    })
  })

  describe('unfriending and account deletion', () => {
    it('unfriending mid-challenge removes the pair from each other’s scoreboards, and only that pair', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN); await act('accept', id)
      as(CAL); await act('accept', id)
      const ids = async (user: string) => {
        as(user)
        return (await (await board(id)).json()).rows.map((r: { userId: string }) => r.userId).sort()
      }
      expect(await ids(ADA)).toEqual([ADA, BEN, CAL].sort())
      await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [ADA, BEN])
      expect(await ids(ADA)).toEqual([ADA, CAL].sort())
      expect(await ids(BEN)).toEqual([BEN, CAL].sort())
      expect(await ids(CAL)).toEqual([ADA, BEN, CAL].sort())
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE user_id = ANY($1::uuid[])`, [ALL])).toBe(3)
    })

    it('after the creator and a member unfriend, the member no longer gets the creator’s id or name, on the scoreboard or the list', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN); await act('accept', id)
      as(CAL); await act('accept', id)
      // While friends: the creator is named.
      as(BEN)
      expect((await (await board(id)).json()).challenge).toMatchObject({ creatorId: ADA, creatorName: 'Ada Test' })
      await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [ADA, BEN])
      const body = JSON.stringify((await (await board(id)).json()).challenge) + JSON.stringify(await list())
      expect(body).not.toContain(ADA)
      expect(body).not.toContain('Ada Test')
      const sb = (await (await board(id)).json()).challenge
      expect(sb).toMatchObject({ creatorId: null, creatorName: 'A friend', isCreator: false })
      const mine = (await list()).challenges.find((c: { id: string }) => c.id === id)
      expect(mine).toMatchObject({ creatorId: null, creatorName: 'A friend' })
      // The creator and a remaining friend still see the name.
      as(ADA)
      expect((await (await board(id)).json()).challenge).toMatchObject({ creatorId: ADA, isCreator: true })
      as(CAL)
      expect((await (await board(id)).json()).challenge).toMatchObject({ creatorId: ADA, creatorName: 'Ada Test' })
    })

    it('deleting an invitee removes their membership; deleting the creator removes the challenge and every membership', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      await pool.query(`DELETE FROM users WHERE id = $1`, [BEN])
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE user_id = $1`, [BEN])).toBe(0)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1`, [id])).toBe(2)
      await pool.query(`DELETE FROM users WHERE id = $1`, [ADA])
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE id = $1`, [id])).toBe(0)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1`, [id])).toBe(0)
      // put the two back for the tests that follow
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code) VALUES
           ($1, 'challenges-01@example.com', 'x', 'Australia/Brisbane', true, 'Ada Test', 'TST-C01'),
           ($2, 'challenges-02@example.com', 'x', $3, true, 'Ben Test', 'TST-C02')`, [ADA, BEN, LA])
    })
  })

  describe('cancelling (#4703)', () => {
    const status = async (id: string) => (await pool.query(`SELECT status FROM friend_challenges WHERE id = $1`, [id])).rows[0].status as string

    it('lets the creator cancel; it leaves every member’s list and its scoreboard is a 404', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN)
      await act('accept', id)
      expect((await list()).challenges).toHaveLength(1)
      as(ADA)
      const res = await act('cancel', id)
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await status(id)).toBe('cancelled')
      for (const who of [ADA, BEN, CAL]) {
        as(who)
        expect((await list()).challenges).toEqual([])
        expect((await board(id)).status).toBe(404)
      }
    })

    it('a participant who is not the creator, and a stranger, get the 404 and nothing changes', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      as(BEN)
      await act('accept', id)
      for (const who of [BEN, CAL, DEE]) {
        as(who)
        expect((await act('cancel', id)).status).toBe(404)
      }
      expect(await status(id)).toBe('active')
      as(ADA)
      expect((await list()).challenges).toHaveLength(1)
    })

    it('a cancelled, a finished or an unknown challenge cannot be cancelled', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      as(ADA)
      expect((await act('cancel', id)).status).toBe(200)
      expect((await act('cancel', id)).status).toBe(404)
      const over = await newChallenge(ADA, 'sessions', [BEN])
      await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 10, ends_on = ends_on - 10 WHERE id = $1`, [over])
      as(ADA)
      expect((await act('cancel', over)).status).toBe(404)
      expect(await status(over)).toBe('active')
      expect((await act('cancel', MISSING)).status).toBe(404)
    })

    it('after a cancel, a member cannot leave and an invitee cannot decline: both get the 404 and nothing is rewritten', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN, CAL])
      as(BEN)
      await act('accept', id)
      as(ADA)
      expect((await act('cancel', id)).status).toBe(200)
      const before = await memberRows()
      as(BEN)
      expect((await act('leave', id)).status).toBe(404)
      as(CAL)
      expect((await act('decline', id)).status).toBe(404)
      expect(await memberRows()).toEqual(before)
    })

    it('frees the creator’s slot and the invitee’s pending invite', async () => {
      const id = await newChallenge(ADA, 'sessions', [BEN])
      as(ADA)
      await act('cancel', id)
      as(BEN)
      expect((await list()).challenges).toEqual([])
      expect((await act('accept', id)).status).toBe(404)
    })
  })

  describe('a cap on pending invites per person (#4703)', () => {
    const pending = async (user: string) =>
      count(`SELECT count(*)::int AS n FROM friend_challenge_members m JOIN friend_challenges c ON c.id = m.challenge_id
             WHERE m.user_id = $1 AND m.state = 'invited' AND c.status = 'active'
               AND c.ends_on >= (now() AT TIME ZONE 'Australia/Brisbane')::date`, [user])
    // Each creator in CROWD is a friend of Ben, who is the invitee under test.
    beforeEach(async () => {
      for (const [i, id] of CROWD.entries()) {
        await pool.query(
          `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
           VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3, $4) ON CONFLICT (id) DO NOTHING`,
          [id, `challenges-crowd-${i}@example.com`, `Crowd ${i}`, `TST-D${String(i).padStart(2, '0')}`])
        await befriend(id, BEN)
      }
    })

    it('refuses the 11th pending invite with a plain 409 that names no one, and writes nothing', async () => {
      for (const id of CROWD.slice(0, 10)) { as(id); expect((await create('sessions', [BEN])).status).toBe(201) }
      expect(await pending(BEN)).toBe(10)
      as(CROWD[10])
      const res = await create('sessions', [BEN])
      expect(res.status).toBe(409)
      const said = JSON.stringify(await res.json())
      expect(said).not.toMatch(/Ben/)
      expect(await pending(BEN)).toBe(10)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [CROWD[10]])).toBe(0)
    })

    it('refuses the whole create when any one invitee is full, so the others are not invited either', async () => {
      await befriend(CROWD[10], CAL)
      for (const id of CROWD.slice(0, 10)) { as(id); await create('sessions', [BEN]) }
      as(CROWD[10])
      expect((await create('sessions', [CAL, BEN])).status).toBe(409)
      expect(await pending(CAL)).toBe(0)
    })

    it('answering an invite frees a place; an ended challenge does not count', async () => {
      const ids: string[] = []
      for (const id of CROWD.slice(0, 10)) ids.push(await newChallenge(id, 'sessions', [BEN]))
      as(BEN)
      await act('decline', ids[0])
      await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 10, ends_on = ends_on - 10 WHERE id = $1`, [ids[1]])
      as(CROWD[10]); expect((await create('sessions', [BEN])).status).toBe(201)
      as(CROWD[11]); expect((await create('sessions', [BEN])).status).toBe(201)
      as(CROWD[11]); expect(await pending(BEN)).toBe(10)
    })

    it('invites from people who are no longer friends do not fill the place', async () => {
      for (const id of CROWD.slice(0, 10)) { as(id); expect((await create('sessions', [BEN])).status).toBe(201) }
      for (const id of CROWD.slice(0, 10)) {
        await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [id, BEN])
      }
      as(BEN)
      expect((await list()).challenges).toEqual([])
      as(CROWD[10])
      expect((await create('sessions', [BEN])).status).toBe(201)
    })

    it('twelve creates at once aimed at one person leave at most ten pending invites', async () => {
      const { getDb } = await import('@/lib/data/postgres/client')
      const { createFriendChallenge } = await import('@/lib/data/postgres/slices/friend-challenges')
      const results = await Promise.allSettled(CROWD.map(id => createFriendChallenge(getDb(), id, { metric: 'sessions', mode: 'compete', inviteeIds: [BEN] })))
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(10)
      expect(results.filter(r => r.status === 'rejected')).toHaveLength(2)
      expect(await pending(BEN)).toBe(10)
    })
  })
})
