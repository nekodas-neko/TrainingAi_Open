// #4942 — what one person can learn or do about another, through friends and trainers. Real
// Postgres, made-up accounts, the real routes and slices; only the session and the rate limiter are
// stubbed. Each block names the function that lacked the check and shows it now has it.
//
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-0000000f4942'
const BEN = '00000000-0000-4000-8000-0000000f4943'
const CY = '00000000-0000-4000-8000-0000000f4944'
const DORMANT = '00000000-0000-4000-8000-0000000f4945'
const TRAINER = '00000000-0000-4000-8000-0000000f4946'
const TRAINEE = '00000000-0000-4000-8000-0000000f4947'
const ALL = [ADA, BEN, CY, DORMANT, TRAINER, TRAINEE]

const { state } = vi.hoisted(() => ({ state: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const ONE_ANSWER = { message: 'If that account exists, the request was sent or is already there' }
const JSON_HEADERS = { 'Content-Type': 'application/json' }

describe.skipIf(!canRun)('friend and trainer authorisation (#4942)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  const as = (id: string | null) => { state.user = id }
  const post = (url: string, body: unknown) =>
    new Request(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
  const patch = (url: string, body: unknown) =>
    new Request(url, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) })
  const count = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows[0].n as number

  async function befriend(a: string, b: string, status = 'accepted') {
    await pool.query(
      `DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`, [a, b])
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, $3)`, [a, b, status])
  }
  async function seedPr(userId: string, exercise = 'Test Squat') {
    const { rows } = await pool.query(
      `INSERT INTO personal_records (user_id, exercise_name, estimated_1rm, achieved_at) VALUES ($1, $2, 100, now()) RETURNING id`, [userId, exercise])
    return rows[0].id as string
  }
  async function seedSession(userId: string, completed = true) {
    const { rows } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
       VALUES ($1, 'Made-up session', now() - interval '2 hours', $2) RETURNING id`,
      [userId, completed ? new Date() : null])
    return rows[0].id as string
  }
  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    pool = getPool()
    db = getDb()
    await wipe()
    const codes: Record<string, string> = { [ADA]: 'TST-A942', [BEN]: 'TST-B942', [CY]: 'TST-C942', [DORMANT]: 'TST-D942', [TRAINER]: 'TST-T942', [TRAINEE]: 'TST-E942' }
    for (const id of ALL) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', $3, $4, $5)`,
        [id, `authz-4942-${id.slice(-4)}@example.com`, id !== DORMANT, `Person ${id.slice(-4)}`, codes[id] ?? `TST-F${id.slice(-4)}`])
    }
  })
  afterAll(async () => { if (canRun) await wipe() })

  beforeEach(async () => {
    as(null)
    await pool.query(`UPDATE users SET is_active = (id <> $1::uuid) WHERE id = ANY($2::uuid[])`, [DORMANT, ALL])
    await pool.query(`DELETE FROM friend_reactions WHERE from_user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM personal_records WHERE user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM trainer_relationships WHERE trainer_id = ANY($1::uuid[]) OR trainee_id = ANY($1::uuid[])`, [ALL])
  })

  // ── 1. requestTrainee answered differently for no account, an account and a duplicate ──────────
  describe('POST /api/trainer/relationships gives one answer', () => {
    it('no account, an account, an inactive account and a duplicate all answer the same 202 body', async () => {
      const { POST } = await import('@/app/api/trainer/relationships/route')
      as(TRAINER)
      const asks = ['nobody-4942@example.com', 'TST-E942', 'TST-D942', 'TST-E942']
      const answers: Array<[number, unknown]> = []
      for (const emailOrCode of asks) {
        const res = await POST(post('http://localhost/x', { emailOrCode }))
        answers.push([res.status, await res.json()])
      }
      for (const a of answers) expect(a).toEqual([202, ONE_ANSWER])
      // Only the real, active account got a row, and only one.
      expect(await count(`SELECT count(*)::int AS n FROM trainer_relationships WHERE trainer_id = $1`, [TRAINER])).toBe(1)
      expect(await count(`SELECT count(*)::int AS n FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2`, [TRAINER, DORMANT])).toBe(0)
    })

    it('a request inside the cool-off after a revoke answers the same and changes nothing', async () => {
      const { POST } = await import('@/app/api/trainer/relationships/route')
      await pool.query(`INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, 'revoked')`, [TRAINER, TRAINEE])
      as(TRAINER)
      const res = await POST(post('http://localhost/x', { emailOrCode: 'TST-E942' }))
      expect([res.status, await res.json()]).toEqual([202, ONE_ANSWER])
      expect((await pool.query(`SELECT status FROM trainer_relationships WHERE trainer_id = $1`, [TRAINER])).rows[0].status).toBe('revoked')
    })

    it('asking yourself keeps its own answer', async () => {
      const { POST } = await import('@/app/api/trainer/relationships/route')
      as(TRAINER)
      expect((await POST(post('http://localhost/x', { emailOrCode: 'TST-T942' }))).status).toBe(400)
    })

    it('a made-up address takes the pair lock and reads the pair like a real one', async () => {
      const steps = async (emailOrCode: string) => {
        const log: string[] = []
        const tx = {
          execute: async () => { log.push('lock'); return { rows: [] } },
          select: () => ({ from: () => ({ where: () => ({ limit: async () => { log.push('read-pair'); return [] } }) }) }),
          insert: () => ({ values: () => ({ onConflictDoNothing: () => ({ returning: async () => { log.push('insert'); return [{}] } }) }) }),
        }
        const fake = {
          select: () => ({ from: () => ({ where: () => ({ limit: async () => {
            log.push('find')
            return emailOrCode === 'real' ? [{ id: TRAINEE, isActive: true }] : []
          } }) }) }),
          transaction: async (fn: (t: typeof tx) => Promise<unknown>) => { log.push('begin'); return fn(tx) },
        }
        const { requestTrainee } = await import('@/lib/data/postgres/slices/trainer')
        await requestTrainee(fake as never, TRAINER, emailOrCode).catch(() => undefined)
        return log.slice(0, 4)
      }
      expect(await steps('nobody@example.com')).toEqual(['find', 'begin', 'lock', 'read-pair'])
      expect(await steps('real')).toEqual(await steps('nobody@example.com'))
    })
  })

  // ── 2. getFriendIds and the request lookups had no is_active check ──────────────────────────────
  describe('a deactivated account', () => {
    it('drops out of getFriendIds, the friends list and the feed', async () => {
      const { getFriendIds, listFriendships } = await import('@/lib/data/postgres/slices/social')
      const { loadFriendFeed } = await import('@/lib/data/postgres/slices/friend-feed')
      await befriend(ADA, BEN)
      await befriend(ADA, CY)
      await seedPr(CY)
      expect((await getFriendIds(db, ADA)).sort()).toEqual([BEN, CY].sort())
      await pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [CY])
      expect(await getFriendIds(db, ADA)).toEqual([BEN])
      expect((await listFriendships(db, ADA)).map(f => f.otherUser.id)).toEqual([BEN])
      const feed = await loadFriendFeed(db, await getFriendIds(db, ADA))
      expect(feed.events.some(e => e.userId === CY)).toBe(false)
      // And the other direction: the deactivated person's own view of the friend is not asked about here.
    })

    it('a friend request to a never-invited account creates nothing and answers like any other', async () => {
      const { POST } = await import('@/app/api/friends/route')
      as(ADA)
      const real = await POST(post('http://localhost/x', { emailOrCode: 'TST-B942' }))
      const dormant = await POST(post('http://localhost/x', { emailOrCode: 'TST-D942' }))
      expect([real.status, await real.json()]).toEqual([202, ONE_ANSWER])
      expect([dormant.status, await dormant.json()]).toEqual([202, ONE_ANSWER])
      expect(await count(`SELECT count(*)::int AS n FROM friendships WHERE addressee_id = $1`, [DORMANT])).toBe(0)
      expect(await count(`SELECT count(*)::int AS n FROM friendships WHERE addressee_id = $1`, [BEN])).toBe(1)
    })
  })

  // ── 2b. one definition of an active friend, across challenges and saved meals ───────────────────
  describe('a deactivated friend in challenges and saved meals', () => {
    const challengeRoutes = async () => ({
      root: await import('@/app/api/friends/challenges/route'),
      accept: await import('@/app/api/friends/challenges/[id]/accept/route'),
    })
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
    const setActive = (id: string, on: boolean) => pool.query(`UPDATE users SET is_active = $2 WHERE id = $1`, [id, on])
    const newChallenge = async (creator: string, invitees: string[], mode: 'compete' | 'team' = 'compete') => {
      const { root } = await challengeRoutes()
      as(creator)
      const res = await root.POST(post('http://localhost/x', { metric: 'sessions', mode, ...(mode === 'team' ? { target: 10 } : {}), inviteeIds: invitees }))
      expect(res.status).toBe(201)
      return (await res.json()).id as string
    }
    const listIds = async (viewer: string) => {
      const { root } = await challengeRoutes()
      as(viewer)
      return ((await (await root.GET(new Request('http://localhost/api/friends/challenges'))).json()).challenges as Array<{ id: string }>).map(c => c.id)
    }

    it('cannot be invited, and drops an invite already sent', async () => {
      const { root } = await challengeRoutes()
      await befriend(ADA, BEN)
      await setActive(BEN, false)
      as(ADA)
      const res = await root.POST(post('http://localhost/x', { metric: 'sessions', inviteeIds: [BEN] }))
      expect(res.status).toBe(404)
      await setActive(BEN, true)
      const id = await newChallenge(ADA, [BEN])
      expect(await listIds(BEN)).toContain(id)
      await setActive(ADA, false)
      expect(await listIds(BEN)).not.toContain(id)
      await setActive(ADA, true)
      expect(await listIds(BEN)).toContain(id)
    })

    it('cannot accept a challenge from a creator who was deactivated', async () => {
      const { accept } = await challengeRoutes()
      await befriend(ADA, BEN)
      const id = await newChallenge(ADA, [BEN])
      await setActive(ADA, false)
      as(BEN)
      expect((await accept.POST(post('http://localhost/x', {}), ctx(id))).status).toBe(404)
      await setActive(ADA, true)
      expect((await accept.POST(post('http://localhost/x', {}), ctx(id))).status).toBeLessThan(300)
    })

    it('has no scoreboard row in a compete challenge', async () => {
      const { root, accept } = await challengeRoutes()
      await befriend(ADA, BEN)
      const id = await newChallenge(ADA, [BEN])
      as(BEN)
      await accept.POST(post('http://localhost/x', {}), ctx(id))
      const ids = async () => {
        as(ADA)
        const res = await root.GET(new Request(`http://localhost/api/friends/challenges?id=${id}`))
        return ((await res.json()).rows as Array<{ userId: string }>).map(r => r.userId)
      }
      expect(await ids()).toContain(BEN)
      await setActive(BEN, false)
      expect(await ids()).not.toContain(BEN)
      await setActive(BEN, true)
      expect(await ids()).toContain(BEN)
    })

    it('leaves a deactivated member’s share out of the team total and head count', async () => {
      const { root, accept } = await challengeRoutes()
      await befriend(ADA, BEN)
      const id = await newChallenge(ADA, [BEN], 'team')
      as(BEN)
      await accept.POST(post('http://localhost/x', {}), ctx(id))
      await pool.query(`UPDATE friend_challenge_members SET accepted_at = now() - interval '3 days' WHERE challenge_id = $1`, [id])
      // Started now, not an hour ago: the week starts on today's date in Brisbane, so a start an hour
      // back falls on yesterday for the first hour after Brisbane midnight (14:00-15:00 UTC).
      const { rows: [w] } = await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
         VALUES ($1, 'Made-up session', now(), now()) RETURNING id`, [BEN])
      await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, logged_at) VALUES ($1, 'Made-up lift', 100, now())`, [w.id])
      const total = async () => {
        as(ADA)
        const body = await (await root.GET(new Request(`http://localhost/api/friends/challenges?id=${id}`))).json()
        return [body.total, body.memberCount]
      }
      expect(await total()).toEqual([1, 2])
      await setActive(BEN, false)
      expect(await total()).toEqual([0, 1])
      await setActive(BEN, true)
      expect(await total()).toEqual([1, 2])
    })

    it('shows no saved meals, like a non-friend, and shows them again when reactivated', async () => {
      const { listFriendSavedMeals } = await import('@/lib/data/postgres/slices/social')
      await pool.query(`UPDATE users SET preferences = '{"shareMealLibrary": true}'::jsonb WHERE id = $1`, [BEN])
      await befriend(ADA, BEN)
      const { rows: [f] } = await pool.query(`SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2`, [ADA, BEN])
      expect(await listFriendSavedMeals(db, f.id, ADA)).toEqual([])
      await setActive(BEN, false)
      expect(await listFriendSavedMeals(db, f.id, ADA)).toBeNull()
      await setActive(BEN, true)
      expect(await listFriendSavedMeals(db, f.id, ADA)).toEqual([])
    })
  })

  // ── 8. a trainee kept a live view of an ex-trainer's name and avatar ───────────────────────────
  describe('a trainee’s received programs', () => {
    async function assigned() {
      const { rows: rel } = await pool.query(
        `INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, 'accepted') RETURNING id`, [TRAINER, TRAINEE])
      const { rows: prog } = await pool.query(
        `INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'Made-up block', false) RETURNING id`, [TRAINEE])
      await pool.query(`INSERT INTO trainer_program_assignments (relationship_id, program_id) VALUES ($1, $2)`, [rel[0].id, prog[0].id])
      return rel[0].id as string
    }

    it('name the trainer while the relationship is active, and nobody after a revoke', async () => {
      const { listProgramsAssignedTo } = await import('@/lib/data/postgres/slices/trainer')
      const relId = await assigned()
      const live = await listProgramsAssignedTo(db, TRAINEE)
      expect(live[0].trainer.id).toBe(TRAINER)
      expect(live[0].trainer.displayName).toBe(`Person ${TRAINER.slice(-4)}`)

      await pool.query(`UPDATE trainer_relationships SET status = 'revoked' WHERE id = $1`, [relId])
      await pool.query(`UPDATE users SET display_name = 'Renamed Later', avatar = 'data:image/png;base64,AAAA' WHERE id = $1`, [TRAINER])
      const after = await listProgramsAssignedTo(db, TRAINEE)
      expect(after).toHaveLength(1) // the program and where it came from are still the trainee's
      expect(after[0].trainer).toEqual({ id: null, displayName: null, name: null, avatar: null })
      expect(JSON.stringify(after)).not.toContain('Renamed Later')
      expect(JSON.stringify(after)).not.toContain(TRAINER)
    })
  })

  // ── 9 and 10. reactions ────────────────────────────────────────────────────────────────────────
  describe('reactions', () => {
    const react = async (from: string, eventKind: string, eventId: string) => {
      as(from)
      const { POST } = await import('@/app/api/friends/reactions/route')
      return POST(post('http://localhost/x', { eventKind, eventId, kind: 'cheer' }))
    }
    const listFor = async (who: string) => {
      as(who)
      const { GET } = await import('@/app/api/friends/reactions/route')
      return (await (await GET(new Request('http://localhost/x'))).json()).reactions as Array<{ eventId: string }>
    }

    it('from an earlier friendship do not come back when the two become friends again', async () => {
      await befriend(ADA, BEN)
      const pr = await seedPr(BEN)
      expect((await react(ADA, 'pr', pr)).status).toBeLessThan(300)
      expect(await listFor(BEN)).toHaveLength(1)

      // Unfriend, wait a moment, friend again.
      await pool.query(`DELETE FROM friendships WHERE requester_id = $1 OR addressee_id = $1`, [ADA])
      await new Promise(r => setTimeout(r, 20))
      await befriend(ADA, BEN)
      expect(await listFor(BEN)).toHaveLength(0)
      expect(await listFor(ADA)).toHaveLength(0)

      // Cheering the same record again, in this friendship, shows.
      expect((await react(ADA, 'pr', pr)).status).toBeLessThan(300)
      expect(await listFor(BEN)).toHaveLength(1)
    })

    it('are refused for the same people as before, from one lookup of the one event', async () => {
      await befriend(ADA, BEN)
      await befriend(ADA, CY)
      const ben = await seedPr(BEN)
      const cy = await seedPr(CY)
      const unfinished = await seedSession(BEN, false)
      const mine = await seedPr(ADA)
      expect((await react(ADA, 'pr', ben)).status).toBeLessThan(300)
      expect((await react(ADA, 'session', await seedSession(BEN))).status).toBeLessThan(300)
      for (const [kind, id] of [['pr', mine], ['session', unfinished], ['pr', '00000000-0000-4000-8000-0000000f49ff']] as const) {
        expect((await react(ADA, kind, id)).status).toBe(404)
      }
      // A stranger, then a deactivated friend: the same 404.
      expect((await react(BEN, 'pr', cy)).status).toBe(404)
      await pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [CY])
      expect((await react(ADA, 'pr', cy)).status).toBe(404)
    })

    it('keep the feed’s window: an event past the newest fifty is refused, one inside it is not', async () => {
      await befriend(ADA, BEN)
      const oldest = await seedPr(BEN)
      await pool.query(`UPDATE personal_records SET achieved_at = now() - interval '30 days' WHERE id = $1`, [oldest])
      for (let i = 0; i < 55; i++) await seedPr(BEN, `Test Lift ${i}`)
      expect((await react(ADA, 'pr', oldest)).status).toBe(404)
      const newest = (await pool.query(`SELECT id FROM personal_records WHERE user_id = $1 ORDER BY achieved_at DESC LIMIT 1`, [BEN])).rows[0].id
      expect((await react(ADA, 'pr', newest)).status).toBeLessThan(300)
    })
  })

  // ── 11. the trainer icon and the friend PATCH action ───────────────────────────────────────────
  describe('short text and schema checks', () => {
    it('the trainer icon is cleaned like the names beside it', async () => {
      const { AssignProgramBodySchema } = await import('@trainingai/shared/validation/trainer')
      const parse = (icon: string | null | undefined) => AssignProgramBodySchema.parse({
        program: { name: 'Block', sessions: [{ name: 'Upper', icon, exercises: [] }] },
      }).program.sessions[0].icon
      expect(parse('  💪\n\u0000  ')).toBe('💪')
      expect(parse('a\u202Eb\u200B  c')).toBe('ab c')
      expect(parse('\u200B \n')).toBeNull()
      expect(parse(null)).toBeNull()
      expect(parse(undefined)).toBeUndefined()
    })

    it('PATCH /api/friends/[id] reads its action by schema: a stray key or a wrong type is a 400 and changes nothing', async () => {
      const { PATCH } = await import('@/app/api/friends/[id]/route')
      await befriend(ADA, BEN, 'pending')
      const { rows } = await pool.query(`SELECT id FROM friendships WHERE requester_id = $1`, [ADA])
      const params = { params: Promise.resolve({ id: rows[0].id as string }) }
      as(BEN)
      for (const body of [{ action: 'accept', extra: 1 }, { action: ['accept'] }, { action: 'ACCEPT' }, {}, null]) {
        expect((await PATCH(patch('http://localhost/x', body), params)).status).toBe(400)
      }
      expect((await pool.query(`SELECT status FROM friendships WHERE id = $1`, [rows[0].id])).rows[0].status).toBe('pending')
      expect((await PATCH(patch('http://localhost/x', { action: 'accept' }), params)).status).toBe(200)
    })
  })
})
