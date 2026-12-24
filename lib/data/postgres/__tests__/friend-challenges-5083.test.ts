// #5083: the same challenge sent twice is one challenge, and a team week's total does not move when an
// account in it is switched off. Made-up accounts, the real route and repository; only the session and the
// rate limiter are stubbed. Runs only against a real local dev Postgres, like its siblings.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ADA = '00000000-0000-4000-8000-000000508301'
const BEN = '00000000-0000-4000-8000-000000508302'
const CAL = '00000000-0000-4000-8000-000000508303'
const ALL = [ADA, BEN, CAL]

const { state } = vi.hoisted(() => ({ state: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

describe.skipIf(!canRun)('friends’ challenges leftovers (#5083)', () => {
  let pool: import('pg').Pool

  const route = () => import('@/app/api/friends/challenges/route')
  const send = async (body: unknown) => {
    state.user = ADA
    const res = await (await route()).POST(new Request('http://localhost/x', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
    return { status: res.status, id: (await res.json()).id as string }
  }
  const made = async () => (await pool.query(`SELECT count(*)::int AS n FROM friend_challenges WHERE creator_id = $1`, [ADA])).rows[0].n as number
  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
    for (const id of ALL) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', true, $3, $4)`,
        [id, `left-5083-${id.slice(-2)}@example.com`, `Person ${id.slice(-2)}`, `TST-L${id.slice(-2)}`])
    }
  })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    state.user = null
    await pool.query(`UPDATE users SET is_active = true WHERE id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM friend_challenges WHERE creator_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [ALL])
    for (const friend of [BEN, CAL]) {
      await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')`, [ADA, friend])
    }
  })

  describe('a challenge sent twice', () => {
    const body = { metric: 'sessions', inviteeIds: [BEN, CAL] }

    it('is answered with the one already made, in either order of people', async () => {
      const first = await send(body)
      const again = await send({ metric: 'sessions', inviteeIds: [CAL, BEN.toUpperCase()] })
      expect([first.status, again.status]).toEqual([201, 201])
      expect(again.id).toBe(first.id)
      expect(await made()).toBe(1)
    })

    it('arriving twice at once makes one', async () => {
      const [a, b] = await Promise.all([send(body), send(body)])
      expect(a.id).toBe(b.id)
      expect(await made()).toBe(1)
    })

    it('is a new challenge for other people, another measure or mode, or after a minute', async () => {
      const first = await send(body)
      const others = [
        { metric: 'sessions', inviteeIds: [BEN] },
        { metric: 'volume', inviteeIds: [BEN, CAL] },
        { metric: 'sessions', mode: 'team', target: 10, inviteeIds: [BEN, CAL] },
      ]
      for (const other of others) expect((await send(other)).id).not.toBe(first.id)
      await pool.query(`UPDATE friend_challenges SET created_at = now() - interval '61 seconds' WHERE id = $1`, [first.id])
      expect((await send(body)).id).not.toBe(first.id)
      expect(await made()).toBe(5)
    })

    it.each([
      ['declined', `UPDATE friend_challenge_members SET state = 'declined' WHERE challenge_id = $1 AND user_id = '${BEN}'`],
      ['left', `UPDATE friend_challenge_members SET state = 'left' WHERE challenge_id = $1 AND user_id = '${ADA}'`],
      ['ended', `UPDATE friend_challenges SET starts_on = starts_on - 30, ends_on = ends_on - 30 WHERE id = $1`],
    ])('is a new challenge once the first was %s', async (_how, change) => {
      const first = await send(body)
      await pool.query(change, [first.id])
      const again = await send(body)
      expect(again.status).toBe(201)
      expect(again.id).not.toBe(first.id)
    })

    it('is not refused as one too many when it is the fifth sent again', async () => {
      for (const metric of ['sessions', 'volume']) await send({ metric, inviteeIds: [BEN] })
      for (const metric of ['sessions', 'volume']) await send({ metric, inviteeIds: [CAL] })
      const fifth = await send(body)
      expect(await send(body)).toEqual({ status: 201, id: fifth.id })
      expect((await send({ metric: 'volume', inviteeIds: [BEN, CAL] })).status).toBe(409)
    })
  })

  it('keeps a switched-off member’s share in a team total, as when they leave', async () => {
    const { getRepositoryAsync } = await import('@/lib/data')
    const repo = await getRepositoryAsync()
    const { id } = await send({ metric: 'sessions', mode: 'team', target: 10, inviteeIds: [BEN, CAL] })
    for (const member of [BEN, CAL]) await repo.acceptFriendChallenge(member, id)
    await pool.query(`UPDATE friend_challenge_members SET accepted_at = now() - interval '3 days' WHERE challenge_id = $1`, [id])
    const train = async (userId: string) => {
      // Started now: an hour back is yesterday for the first hour after Brisbane midnight.
      const { rows: [w] } = await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
         VALUES ($1, 'Made-up session', now(), now()) RETURNING id`, [userId])
      await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, logged_at) VALUES ($1, 'Made-up lift', 100, now())`, [w.id])
    }
    const total = async () => {
      state.user = ADA
      const res = await (await route()).GET(new Request(`http://localhost/api/friends/challenges?id=${id}`))
      const week = await res.json()
      return [week.total, week.memberCount]
    }
    await train(BEN)
    await train(CAL)
    expect(await total()).toEqual([2, 3])
    await repo.deactivateUser(BEN)
    expect(await total()).toEqual([2, 2])
    // Switched on again they are still out of the week, and what they do now does not count.
    await repo.activateUser(BEN)
    await train(BEN)
    expect(await total()).toEqual([2, 2])
  })
})
