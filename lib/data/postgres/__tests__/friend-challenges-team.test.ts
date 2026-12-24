// #4718 — a team week: a friend challenge with a shared target, answered only as a group total.
//
// Driven through the real routes against a real Postgres, like friend-challenges.test.ts. The
// boundary is the feature: a team week never answers one person's figure, every challenge rule
// (friendship checks, both caps, accept/decline/leave/cancel) holds for it, and old rows read as
// compete. Only `auth` and the rate limiter are mocked. Made-up accounts and numbers throughout.
//
// Runs only against a real local dev Postgres, and skips cleanly without one (CI's "Tests" job).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000fd001'
const BEN = '00000000-0000-4000-8000-0000000fd002'
const CAL = '00000000-0000-4000-8000-0000000fd003'
const DEE = '00000000-0000-4000-8000-0000000fd004'
const EVA = '00000000-0000-4000-8000-0000000fd005'
const ALL = [ADA, BEN, CAL, DEE, EVA]
const CROWD = Array.from({ length: 12 }, (_, i) => `00000000-0000-4000-8000-0000000fd1${String(i).padStart(2, '0')}`)
const LA = 'America/Los_Angeles'
const BNE = 'Australia/Brisbane'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null, limitOk: true } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => state.limitOk }))

describe.skipIf(!canRun)('team week (#4718)', () => {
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
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const createRaw = async (body: unknown) => (await routes()).root.POST(req(body))
  const team = async (metric: string, target: number | undefined, inviteeIds: string[]) =>
    createRaw({ metric, mode: 'team', ...(target === undefined ? {} : { target }), inviteeIds })
  const compete = async (metric: string, inviteeIds: string[]) => createRaw({ metric, inviteeIds })
  const list = async () => (await (await routes()).root.GET(new Request('http://localhost/api/friends/challenges'))).json()
  const board = async (id: string) => (await routes()).root.GET(new Request(`http://localhost/api/friends/challenges?id=${encodeURIComponent(id)}`))
  const act = async (verb: 'accept' | 'decline' | 'leave' | 'cancel', id: string) => (await routes())[verb].POST(req(), ctx(id))
  const count = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0].n as number

  async function befriend(a: string, b: string) {
    await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [a, b])
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')`, [a, b])
  }
  async function newTeam(creator: string, metric: string, target: number, invitees: string[]): Promise<string> {
    as(creator)
    const res = await team(metric, target, invitees)
    expect(res.status).toBe(201)
    return (await res.json()).id as string
  }
  async function seedSession(userId: string, day: string, tz: string, minutes: number, volume = 100) {
    const { rows: [s] } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
       VALUES ($1, 'Made-up session', ($2::date::timestamp AT TIME ZONE $3) + ($4 || ' minutes')::interval,
               ($2::date::timestamp AT TIME ZONE $3) + ($4 || ' minutes')::interval + interval '1 hour') RETURNING id`,
      [userId, day, tz, String(minutes)])
    await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, logged_at) VALUES ($1, 'Made-up lift', $2, now())`, [s.id, volume])
  }
  /** Put a member's accept (or leave) at a known local minute of the first day, so what counts is
   *  decided by the fixture and not by when the test happens to run. */
  async function setAcceptAt(id: string, userId: string, day: string, tz: string, minutes: number) {
    await pool.query(
      `UPDATE friend_challenge_members SET accepted_at = ($3::date::timestamp AT TIME ZONE $4) + ($5 || ' minutes')::interval,
              responded_at = ($3::date::timestamp AT TIME ZONE $4) + ($5 || ' minutes')::interval
       WHERE challenge_id = $1 AND user_id = $2`, [id, userId, day, tz, String(minutes)])
  }
  async function setLeftAt(id: string, userId: string, day: string, tz: string, minutes: number) {
    await pool.query(
      `UPDATE friend_challenge_members SET responded_at = ($3::date::timestamp AT TIME ZONE $4) + ($5 || ' minutes')::interval
       WHERE challenge_id = $1 AND user_id = $2 AND state = 'left'`, [id, userId, day, tz, String(minutes)])
  }
  /** The week's first and last day, after moving the week one day back. A week starts on the
   *  creator's local today, so a minute seeded on that day can still be in the future (just after
   *  midnight in Brisbane is mid-afternoon UTC), and accepts and unfriends happen at now(). One day
   *  back, every minute a test seeds on the first day is in the past, whenever the suite runs. */
  const dates = async (id: string) => {
    await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 1, ends_on = ends_on - 1 WHERE id = $1`, [id])
    return (await pool.query(`SELECT to_char(starts_on, 'YYYY-MM-DD') AS s, to_char(ends_on, 'YYYY-MM-DD') AS e FROM friend_challenges WHERE id = $1`, [id])).rows[0] as { s: string; e: string }
  }

  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[...ALL, ...CROWD]])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
    const spec: Array<[string, string, string]> = [[ADA, 'Ada Test', BNE], [BEN, 'Ben Test', LA], [CAL, 'Cal Test', BNE], [DEE, 'Dee Test', BNE], [EVA, 'Eva Test', BNE]]
    for (const [i, c] of CROWD.entries()) spec.push([c, `Crowd ${i} Test`, BNE])
    for (const [id, name, tz] of spec) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code) VALUES ($1, $2, 'x', $3, true, $4, $5)`,
        [id, `team-week-${id.slice(-4)}@example.com`, tz, name, `TST-D${id.slice(-4)}`])
    }
  })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    state.limitOk = true
    as(null)
    await pool.query(`DELETE FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [[...ALL, ...CROWD]])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [[...ALL, ...CROWD]])
    for (const [a, b] of [[ADA, BEN], [ADA, CAL], [ADA, EVA], [BEN, CAL]]) await befriend(a, b)
  })

  describe('starting a team week', () => {
    it('stores a team week with its target and invites up to three friends', async () => {
      as(ADA)
      const res = await team('sessions', 12, [BEN, CAL, EVA])
      expect(res.status).toBe(201)
      const id = (await res.json()).id as string
      const { rows: [c] } = await pool.query(`SELECT mode, metric, target, status FROM friend_challenges WHERE id = $1`, [id])
      expect(c).toMatchObject({ mode: 'team', metric: 'sessions', target: 12, status: 'active' })
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1`, [id])).toBe(4)
    })

    it('refuses a fourth friend, a missing or silly target, and a target on a compete challenge', async () => {
      as(ADA)
      await befriend(ADA, DEE)
      const before = await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])
      expect((await team('sessions', 12, [BEN, CAL, EVA, DEE])).status).toBe(400)
      expect((await team('sessions', undefined, [BEN])).status).toBe(400)
      for (const t of [0, -3, 1.5, 201]) expect((await team('sessions', t, [BEN])).status).toBe(400)
      expect((await team('volume', 2_000_001, [BEN])).status).toBe(400)
      expect((await createRaw({ metric: 'sessions', mode: 'team', target: '12', inviteeIds: [BEN] })).status).toBe(400)
      expect((await createRaw({ metric: 'sessions', mode: 'solo', target: 12, inviteeIds: [BEN] })).status).toBe(400)
      expect((await createRaw({ metric: 'sessions', mode: 'compete', target: 12, inviteeIds: [BEN] })).status).toBe(400)
      expect((await createRaw({ metric: 'sessions', target: 12, inviteeIds: [BEN] })).status).toBe(400)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).toBe(before)
    })

    it('takes a volume target in kg and a body with no mode as a compete challenge', async () => {
      as(ADA)
      expect((await team('volume', 50_000, [BEN])).status).toBe(201)
      const res = await compete('sessions', [BEN])
      expect(res.status).toBe(201)
      const { rows: [c] } = await pool.query(`SELECT mode, target FROM friend_challenges WHERE id = $1`, [(await res.json()).id])
      expect(c).toEqual({ mode: 'versus', target: null })
    })

    it('holds the friendship check: a stranger, a pending request or yourself is the 404 and nothing is written', async () => {
      as(ADA)
      expect((await team('sessions', 12, [DEE])).status).toBe(404)
      expect((await team('sessions', 12, [BEN, DEE])).status).toBe(404)
      expect((await team('sessions', 12, [ADA])).status).toBe(404)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).toBe(0)
    })

    it('the database holds the shape: a team week needs a target, a compete row has none, a target is positive', async () => {
      const bad = async (sql: string, args: unknown[]) => { await expect(pool.query(sql, args)).rejects.toThrow() }
      const ins = `INSERT INTO friend_challenges (creator_id, metric, mode, target, starts_on, ends_on) VALUES ($1, 'sessions', $2, $3, '2030-01-01', '2030-01-07')`
      await bad(ins, [ADA, 'team', null])
      await bad(ins, [ADA, 'versus', 5])
      await bad(ins, [ADA, 'team', 0])
      await bad(ins, [ADA, 'solo', null])
      await pool.query(ins, [ADA, 'team', 5])
      await pool.query(ins, [ADA, 'versus', null])
    })
  })

  describe('caps count team weeks too, and hold under concurrency', () => {
    it('a team week counts toward the five running challenges, in either order', async () => {
      as(ADA)
      // Past the minute in which the same send is one challenge (#5083).
      const age = () => pool.query(`UPDATE friend_challenges SET created_at = created_at - interval '2 minutes' WHERE creator_id = $1`, [ADA])
      for (let i = 0; i < 3; i++) { expect((await team('sessions', 10, [BEN])).status).toBe(201); await age() }
      for (let i = 0; i < 2; i++) { expect((await compete('sessions', [BEN])).status).toBe(201); await age() }
      expect((await team('sessions', 10, [BEN])).status).toBe(409)
      expect((await compete('sessions', [BEN])).status).toBe(409)
    })

    it('twelve simultaneous mixed creates make exactly five', async () => {
      as(ADA)
      // Twelve different sends: the same one repeated is answered as one (#5083).
      const people = [[BEN], [CAL], [BEN, CAL]]
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => i % 2
        ? team('sessions', 10 + i, [BEN])
        : compete(i < 6 ? 'volume' : 'sessions', people[(i / 2) % 3])))
      expect(results.filter(r => r.status === 201).length).toBe(5)
      expect(results.filter(r => r.status === 409).length).toBe(7)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).toBe(5)
    })

    it('team weeks fill an invitee’s ten pending invites like challenges do, with the same plain 409', async () => {
      for (const c of CROWD) await befriend(BEN, c)
      // Ben holds ten invites: five team weeks and five challenges, from two creators.
      for (let i = 0; i < 5; i++) {
        as(CROWD[i]); expect((await team('sessions', 10, [BEN])).status).toBe(201)
        as(CROWD[i + 5]); expect((await compete('sessions', [BEN])).status).toBe(201)
      }
      as(CROWD[10])
      const res = await team('sessions', 10, [BEN])
      expect(res.status).toBe(409)
      expect((await res.json()).error).not.toContain('Ben')
      as(CROWD[11])
      expect((await compete('sessions', [BEN])).status).toBe(409)
      // Answering one frees a place.
      as(BEN)
      const pending = (await list()).challenges[0].id
      expect((await act('decline', pending)).status).toBeLessThan(300)
      as(CROWD[10])
      expect((await team('sessions', 10, [BEN])).status).toBe(201)
    })

    it('twelve simultaneous team creates aimed at one friend leave at most ten pending invites', async () => {
      for (const c of CROWD) await befriend(BEN, c)
      // Distinct targets: these share a session, and the same send repeated is one challenge (#5083).
      const results = await Promise.all(CROWD.map((c, i) => { as(c); return team('sessions', 10 + i, [BEN]) }))
      const made = results.filter(r => r.status === 201).length
      expect(made).toBeLessThanOrEqual(10)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE user_id = $1 AND state = 'invited'`, [BEN])).toBe(made)
    })
  })

  describe('the answer: a group total and nothing about any one person', () => {
    it('returns exactly total, target, reached, daysLeft and memberCount, with the summary the list shows', async () => {
      const id = await newTeam(ADA, 'sessions', 5, [BEN, CAL])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await setAcceptAt(id, BEN, s, LA, -60)
      await seedSession(ADA, s, BNE, 60)
      await seedSession(BEN, s, LA, 90)
      await seedSession(BEN, s, LA, 200)

      for (const viewer of [ADA, BEN]) {
        as(viewer)
        const res = await board(id)
        expect(res.status).toBe(200)
        const b = await res.json()
        expect(Object.keys(b).sort()).toEqual(['asOf', 'challenge', 'daysLeft', 'memberCount', 'reached', 'target', 'total'])
        expect(b).toMatchObject({ total: 3, target: 5, reached: false, memberCount: 2 })
        expect(b.daysLeft).toBeGreaterThanOrEqual(1)
        expect(b.daysLeft).toBeLessThanOrEqual(7)
        expect(b.challenge).toMatchObject({ mode: 'team', target: 5, metric: 'sessions' })
        // No person's id, name, state, score or rank is anywhere in it, bar the creator the list names.
        const text = JSON.stringify(b)
        for (const user of [BEN, CAL]) expect(text).not.toContain(user)
        expect(text).not.toContain('Ben Test')
        expect(text).not.toContain('Cal Test')
        expect(b.rows).toBeUndefined()
        expect(text).not.toMatch(/"(score|rank|rows|isMe)"/)
      }
    })

    it('says reached once the total meets the target, leaves out the invited, and sums volume', async () => {
      const id = await newTeam(ADA, 'volume', 1000, [BEN, CAL])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await setAcceptAt(id, BEN, s, LA, -60)
      await seedSession(ADA, s, BNE, 60, 400)
      as(ADA)
      expect((await (await board(id)).json())).toMatchObject({ total: 400, reached: false, memberCount: 2 })
      await seedSession(BEN, s, LA, 90, 600)
      // Cal was invited and never accepted; Cal's training does not count.
      await seedSession(CAL, s, BNE, 60, 9000)
      expect((await (await board(id)).json())).toMatchObject({ total: 1000, target: 1000, reached: true, memberCount: 2 })
      // A member who leaves keeps what they trained while a member: the bar does not drop.
      as(BEN); await act('leave', id)
      await setLeftAt(id, BEN, s, LA, 24 * 60)
      as(ADA)
      expect((await (await board(id)).json())).toMatchObject({ total: 1000, reached: true, memberCount: 1 })
    })

    it('ignores unfinished and deleted sessions and anything outside the seven days', async () => {
      const id = await newTeam(ADA, 'sessions', 5, [BEN])
      as(BEN); await act('accept', id)
      const { s, e } = await dates(id)
      const day = async (d: string, n: number) => (await pool.query(`SELECT to_char($1::date + $2::int, 'YYYY-MM-DD') AS d`, [d, n])).rows[0].d as string
      await seedSession(ADA, s, BNE, 5)
      await seedSession(ADA, e, BNE, 23 * 60 + 50)
      await seedSession(ADA, await day(s, -1), BNE, 23 * 60 + 55)
      await seedSession(ADA, await day(e, 1), BNE, 5)
      await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Made-up unfinished', ($2::date::timestamp AT TIME ZONE $3) + interval '1 hour')`, [ADA, s, BNE])
      as(ADA)
      expect((await (await board(id)).json()).total).toBe(2)
    })

    it('is a 404 for a stranger, an invitee who has not accepted, and a cancelled week; never for the creator', async () => {
      const id = await newTeam(ADA, 'sessions', 5, [BEN])
      for (const who of [DEE, BEN, EVA]) { as(who); expect((await board(id)).status).toBe(404) }
      as(ADA)
      expect((await board(id)).status).toBe(200)
      expect((await act('cancel', id)).status).toBeLessThan(300)
      expect((await board(id)).status).toBe(404)
    })

    it('a finished week keeps its total and shows no days left', async () => {
      const id = await newTeam(ADA, 'sessions', 1, [BEN])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await seedSession(ADA, s, BNE, 60)
      await pool.query(`UPDATE friend_challenges SET starts_on = starts_on - 10, ends_on = ends_on - 10 WHERE id = $1`, [id])
      await pool.query(`UPDATE workout_sessions SET started_at = started_at - interval '10 days', completed_at = completed_at - interval '10 days' WHERE user_id = $1`, [ADA])
      as(ADA)
      const b = await (await board(id)).json()
      expect(b).toMatchObject({ total: 1, target: 1, reached: true, daysLeft: 0 })
    })
  })

  describe('an unfriend is a leave, and moves nobody\'s total (D1)', () => {
    /** The real removal path: the friendship id, as `who`. */
    const removeFriend = async (who: string, other: string) => {
      const { rows: [f] } = await pool.query(
        `SELECT id FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [who, other])
      const repo = await (await import('@/lib/data')).getRepositoryAsync()
      await repo.removeFriend(f.id, who)
    }
    const totalFor = async (who: string, id: string) => { as(who); return (await (await board(id)).json()) }
    const seed3 = async () => {
      const id = await newTeam(ADA, 'sessions', 9, [BEN, CAL])
      as(BEN); await act('accept', id)
      as(CAL); await act('accept', id)
      const { s } = await dates(id)
      await setAcceptAt(id, BEN, s, LA, -60)
      await setAcceptAt(id, CAL, s, BNE, -60)
      await seedSession(ADA, s, BNE, 60)
      await seedSession(BEN, s, LA, 60)
      await seedSession(BEN, s, LA, 120)
      await seedSession(CAL, s, BNE, 60)
      return { id, s }
    }

    it('the creator unfriends a member: the total is unchanged for the creator and the others, the member gets the 404', async () => {
      const { id } = await seed3()
      expect(await totalFor(ADA, id)).toMatchObject({ total: 4, memberCount: 3 })
      await removeFriend(ADA, BEN)
      for (const who of [ADA, CAL]) {
        const b = await totalFor(who, id)
        expect(b).toMatchObject({ total: 4, memberCount: 2 })
        const row = (await list()).challenges.find((c: { id: string }) => c.id === id)
        expect(row.memberCount).toBe(b.memberCount)
      }
      as(BEN)
      expect((await board(id)).status).toBe(404)
      expect((await list()).challenges).toEqual([])
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1 AND user_id = $2 AND state = 'left' AND responded_at IS NOT NULL`, [id, BEN])).toBe(1)
    })

    it('a member unfriends the creator: same, in the other direction', async () => {
      const { id } = await seed3()
      await removeFriend(BEN, ADA)
      for (const who of [ADA, CAL]) expect(await totalFor(who, id)).toMatchObject({ total: 4, memberCount: 2 })
      as(BEN); expect((await board(id)).status).toBe(404)
    })

    it('sessions after the unfriend do not count, and the share before it stays', async () => {
      const { id } = await seed3()
      await removeFriend(ADA, BEN)
      const { s } = await dates(id)
      await seedSession(BEN, s, LA, 60 * 24 * 3) // starts after the unfriend
      expect((await totalFor(ADA, id)).total).toBe(4)
    })

    it('an unfriend after a leave does not move the total either', async () => {
      const id = await newTeam(ADA, 'sessions', 9, [BEN])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await setAcceptAt(id, BEN, s, LA, -60)
      await seedSession(BEN, s, LA, 60)
      await seedSession(ADA, s, BNE, 60)
      as(BEN); await act('leave', id)
      await setLeftAt(id, BEN, s, LA, 24 * 60)
      expect((await totalFor(ADA, id)).total).toBe(2)
      await removeFriend(ADA, BEN)
      expect((await totalFor(ADA, id)).total).toBe(2)
    })

    it('re-friending does not rejoin anyone', async () => {
      const { id } = await seed3()
      await removeFriend(ADA, BEN)
      await befriend(ADA, BEN)
      expect(await totalFor(ADA, id)).toMatchObject({ total: 4, memberCount: 2 })
      as(BEN); expect((await board(id)).status).toBe(404)
    })

    it('a stranger still gets the same 404', async () => {
      const { id } = await seed3()
      as(DEE); expect((await board(id)).status).toBe(404)
    })

    it('a compete challenge is not affected by an unfriend', async () => {
      as(ADA)
      const res = await compete('sessions', [BEN])
      const id = (await res.json()).id as string
      as(BEN); await act('accept', id)
      await removeFriend(ADA, BEN)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1 AND state = 'accepted'`, [id])).toBe(2)
      as(BEN)
      expect((await board(id)).status).toBe(200)
    })
  })

  describe('joins and leaves do not reveal a figure (D2)', () => {
    it('an accept does not add the sessions from before the accept', async () => {
      const id = await newTeam(ADA, 'sessions', 9, [BEN])
      const { s } = await dates(id)
      await seedSession(ADA, s, BNE, 30)
      await seedSession(BEN, s, LA, 60)
      await seedSession(BEN, s, LA, 90)
      as(ADA)
      expect((await (await board(id)).json()).total).toBe(1)
      as(BEN); await act('accept', id)
      await setAcceptAt(id, BEN, s, LA, 120)
      as(ADA)
      expect((await (await board(id)).json())).toMatchObject({ total: 1, memberCount: 2 })
      // A session after the accept does count.
      await seedSession(BEN, s, LA, 150)
      expect((await (await board(id)).json()).total).toBe(2)
    })

    it('the accept stores its own time, and a real accept moves the window to now', async () => {
      const id = await newTeam(ADA, 'sessions', 9, [BEN])
      const { s } = await dates(id)
      await seedSession(BEN, s, LA, 30)
      as(BEN); await act('accept', id)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenge_members WHERE challenge_id = $1 AND user_id = $2 AND accepted_at IS NOT NULL AND accepted_at >= now() - interval '1 minute'`, [id, BEN])).toBe(1)
      as(ADA)
      expect((await (await board(id)).json()).total).toBe(0)
    })

    it('a leave does not lower the total, and a left member\'s later sessions do not count', async () => {
      const id = await newTeam(ADA, 'sessions', 9, [BEN])
      as(BEN); await act('accept', id)
      const { s } = await dates(id)
      await setAcceptAt(id, BEN, s, LA, -60)
      await seedSession(BEN, s, LA, 60)
      await seedSession(BEN, s, LA, 90)
      as(ADA)
      expect((await (await board(id)).json())).toMatchObject({ total: 2, memberCount: 2 })
      as(BEN); await act('leave', id)
      await setLeftAt(id, BEN, s, LA, 120)
      await seedSession(BEN, s, LA, 180)
      as(ADA)
      expect((await (await board(id)).json())).toMatchObject({ total: 2, memberCount: 1 })
      // The one who left has no scoreboard.
      as(BEN); expect((await board(id)).status).toBe(404)
    })
  })

  describe('every challenge rule holds', () => {
    it('accept, decline, leave and cancel work on a team week, with the same 404s', async () => {
      const id = await newTeam(ADA, 'sessions', 5, [BEN, CAL])
      as(DEE); for (const v of ['accept', 'decline', 'leave', 'cancel'] as const) expect((await act(v, id)).status).toBe(404)
      as(BEN); expect((await act('accept', id)).status).toBeLessThan(300)
      expect((await act('accept', id)).status).toBe(404)
      expect((await act('cancel', id)).status).toBe(404)
      expect((await act('leave', id)).status).toBeLessThan(300)
      as(CAL); expect((await act('decline', id)).status).toBeLessThan(300)
      as(ADA); expect((await act('cancel', id)).status).toBeLessThan(300)
      expect(await count(`SELECT count(*)::int AS n FROM friend_challenges WHERE id = $1 AND status = 'cancelled'`, [id])).toBe(1)
    })

    it('an invite from someone who was unfriended is hidden and cannot be accepted', async () => {
      const id = await newTeam(ADA, 'sessions', 5, [BEN])
      await pool.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [ADA, BEN])
      as(BEN)
      expect((await list()).challenges).toEqual([])
      expect((await act('accept', id)).status).toBe(404)
    })

    it('needs a session and answers the rate limit', async () => {
      as(null); expect((await team('sessions', 5, [BEN])).status).toBe(401)
      as(ADA); state.limitOk = false
      expect((await team('sessions', 5, [BEN])).status).toBe(429)
    })

    it('the list shows team weeks with their mode and target, beside compete challenges', async () => {
      await newTeam(ADA, 'volume', 4000, [BEN])
      as(ADA)
      expect((await compete('sessions', [CAL])).status).toBe(201)
      const l = await list()
      expect(l.challenges.map((c: { mode: string; target: number | null }) => [c.mode, c.target]).sort()).toEqual([['compete', null], ['team', 4000]])
    })
  })

  describe('existing challenges are unchanged', () => {
    it('a row made before this change reads as compete, with no target, and its scoreboard keeps its shape', async () => {
      // The old insert, exactly as #4694 wrote it: no mode and no target.
      const { rows: [c] } = await pool.query(
        `INSERT INTO friend_challenges (creator_id, metric, starts_on, ends_on)
         SELECT $1::uuid, 'sessions', (now() AT TIME ZONE 'Australia/Brisbane')::date, (now() AT TIME ZONE 'Australia/Brisbane')::date + 6 RETURNING id, mode, target`, [ADA])
      expect(c).toMatchObject({ mode: 'versus', target: null })
      await pool.query(`INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state, timezone) VALUES ($1, $2, 1, 'accepted', $3)`, [c.id, ADA, BNE])
      as(ADA)
      const l = await list()
      expect(l.challenges[0]).toMatchObject({ id: c.id, mode: 'compete', target: null })
      const b = await (await board(c.id)).json()
      expect(Object.keys(b).sort()).toEqual(['asOf', 'challenge', 'rows'])
      expect(b.rows[0]).toEqual({ userId: ADA, name: 'Ada Test', isMe: true, state: 'accepted', score: 0, rank: 1 })
    })
  })

  describe('an accept racing an unfriend (#4724 round 4)', () => {
    it('waits for the unfriend, then refuses: the member is never left counted after the friendship is gone', async () => {
      const id = await newTeam(ADA, 'sessions', 12, [BEN])
      const { pairLockKey } = await import('@/lib/data/postgres/slices/social')
      const { Pool } = await import('pg')
      const other = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
      const c2 = await other.connect()
      try {
        // An unfriend in progress: it holds the pair lock and has deleted the friendship, not yet committed.
        await c2.query('BEGIN')
        await c2.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [pairLockKey(ADA, BEN)])
        await c2.query(`DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [ADA, BEN])
        as(BEN)
        const accept = act('accept', id)
        await new Promise(r => setTimeout(r, 300))
        await c2.query('COMMIT')
        const res = await Promise.race([
          accept,
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('accept did not finish')), 10_000)),
        ])
        expect(res.status).toBe(404)
        const { rows: [m] } = await pool.query(`SELECT state FROM friend_challenge_members WHERE challenge_id = $1 AND user_id = $2`, [id, BEN])
        expect(m.state).toBe('invited')
      } finally {
        await c2.query('ROLLBACK').catch(() => {})
        c2.release(); await other.end()
      }
    })
  })
})
