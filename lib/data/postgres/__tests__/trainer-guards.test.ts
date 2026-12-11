// #2300 — the trainer guards, one persona at a time, with a row dump after every refusal.
//
// `trainer-role.test.ts` walks the feature in order and shares state between its tests. This file
// is independent of it: its own accounts, and every refusal is checked by dumping the rows of every
// table a trainer write could reach (programs, sessions, exercises, styles, style sets, assignment
// and relationship rows) before and after, so "nothing was written" is a comparison and not a
// hope. It also drives the repository write directly, because the route guard is the early refusal
// and the write must hold on its own.
//
// Real Postgres, made-up accounts. The session (`auth`) is the only mock; the rate limiter is the
// real one in the last block. Skips cleanly with no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const id = (n: number) => `00000000-0000-4000-8000-0000000fe0${String(n).padStart(2, '0')}`
const TRAINER = id(1)
const TRAINEE = id(2)
const STRANGER = id(3)
const PENDING = id(4) // asked to train TRAINEE, not accepted yet
const REVOKED = id(5) // trained TRAINEE once, revoked
const DORMANT = id(6) // trainee whose account is switched off
const VICTIM = id(7) // an unrelated user with their own data
const ALL = [TRAINER, TRAINEE, STRANGER, PENDING, REVOKED, DORMANT, VICTIM]

const { state } = vi.hoisted(() => ({ state: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const body = (b: unknown) => ({ method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(b) })
const block = (name = 'Guard Block', extra: Record<string, unknown> = {}) => ({
  program: { name, sessions: [{ name: 'A', exercises: [{ exerciseName: 'Bench Press', ...extra }] }] },
})

describe.skipIf(!canRun)('trainer guards (#2300)', () => {
  let pool: import('pg').Pool
  let victimProgram: string
  let victimStyle: string
  const as = (u: string | null) => { state.user = u }

  const routes = async () => ({
    rels: await import('@/app/api/trainer/relationships/route'),
    relId: await import('@/app/api/trainer/relationships/[id]/route'),
    progs: await import('@/app/api/trainer/trainees/[traineeId]/programs/route'),
    mine: await import('@/app/api/trainer/assigned-to-me/route'),
  })
  const assign = async (traineeId: string, b: unknown) =>
    (await routes()).progs.POST(new Request('http://localhost/x', body(b)), { params: Promise.resolve({ traineeId }) })
  const list = async (traineeId: string) =>
    (await routes()).progs.GET(new Request('http://localhost/x'), { params: Promise.resolve({ traineeId }) })
  const act = async (relId: string, action: unknown) =>
    (await routes()).relId.PATCH(new Request('http://localhost/x', body({ action })), { params: Promise.resolve({ id: relId }) })
  const ask = async (emailOrCode: string) =>
    (await routes()).rels.POST(new Request('http://localhost/x', body({ emailOrCode })))

  /** Every row a trainer write could reach, for our accounts only, as one comparable value. */
  async function dump() {
    const q = async (sql: string) => (await pool.query(sql, [ALL])).rows
    return {
      programs: await q(`SELECT id, user_id, name, is_active FROM programs WHERE user_id = ANY($1::uuid[]) ORDER BY id`),
      sessions: await q(`SELECT ps.id, ps.program_id FROM program_sessions ps JOIN programs p ON p.id = ps.program_id WHERE p.user_id = ANY($1::uuid[]) ORDER BY ps.id`),
      exercises: await q(`SELECT se.id, se.session_id, se.style_id FROM session_exercises se JOIN program_sessions ps ON ps.id = se.session_id JOIN programs p ON p.id = ps.program_id WHERE p.user_id = ANY($1::uuid[]) ORDER BY se.id`),
      styles: await q(`SELECT id, user_id, name FROM progression_styles WHERE user_id = ANY($1::uuid[]) ORDER BY id`),
      styleSets: await q(`SELECT ss.id, ss.style_id FROM style_sets ss JOIN progression_styles ps ON ps.id = ss.style_id WHERE ps.user_id = ANY($1::uuid[]) ORDER BY ss.id`),
      assignments: await q(`SELECT a.id, a.relationship_id, a.program_id FROM trainer_program_assignments a JOIN trainer_relationships r ON r.id = a.relationship_id WHERE r.trainer_id = ANY($1::uuid[]) OR r.trainee_id = ANY($1::uuid[]) ORDER BY a.id`),
      relationships: await q(`SELECT id, trainer_id, trainee_id, status FROM trainer_relationships WHERE trainer_id = ANY($1::uuid[]) OR trainee_id = ANY($1::uuid[]) ORDER BY id`),
    }
  }

  async function setRel(trainerId: string, traineeId: string, status: string) {
    const { rows } = await pool.query(
      `INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, $3)
       ON CONFLICT (trainer_id, trainee_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now() RETURNING id`,
      [trainerId, traineeId, status])
    return rows[0].id as string
  }
  const wipe = async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
    // The limiter's counts are kept in the database, so a rerun inside the window would inherit them.
    const { _awaitRateLimitFlushes } = await import('@/lib/rate-limit')
    await _awaitRateLimitFlushes()
    await pool.query(`DELETE FROM rate_limits WHERE key ~ ('(' || array_to_string($1::text[], '|') || ')$')`, [ALL])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
    const codes = ['GRD-TRNR', 'GRD-TRNE', 'GRD-STRG', 'GRD-PEND', 'GRD-REVK', 'GRD-DORM', 'GRD-VICT']
    for (const [i, u] of ALL.entries()) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code)
         VALUES ($1, $2, 'x', 'Australia/Brisbane', $3, $4, $5)`,
        [u, `trainer-guards-${i}@example.com`, u !== DORMANT, `Guard User ${i}`, codes[i]])
    }
    victimProgram = (await pool.query(`INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'Victim Block', true) RETURNING id`, [VICTIM])).rows[0].id
    victimStyle = (await pool.query(`INSERT INTO progression_styles (user_id, name) VALUES ($1, 'Victim Ramp') RETURNING id`, [VICTIM])).rows[0].id
    await pool.query(`INSERT INTO style_sets (style_id, set_number, pct, reps, rest_sec, use_for_1rm) VALUES ($1, 1, 70, 5, 120, true)`, [victimStyle])
  })
  afterAll(async () => { if (canRun) await wipe() })

  // A fixed starting point for every test: the relationships are reset, the trainee keeps one
  // program, and the only rows that differ between tests are the ones the test itself makes.
  let accepted: string
  beforeEach(async () => {
    as(null)
    await pool.query(`DELETE FROM trainer_relationships WHERE trainer_id = ANY($1::uuid[])`, [ALL])
    await pool.query(`DELETE FROM programs WHERE user_id = ANY($1::uuid[]) AND id <> $2`, [ALL, victimProgram])
    await pool.query(`DELETE FROM progression_styles WHERE user_id = ANY($1::uuid[]) AND id <> $2`, [ALL, victimStyle])
    await pool.query(`INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'Trainee Own Block', true)`, [TRAINEE])
    accepted = await setRel(TRAINER, TRAINEE, 'accepted')
    await setRel(PENDING, TRAINEE, 'pending')
    await setRel(REVOKED, TRAINEE, 'revoked')
    await setRel(TRAINER, DORMANT, 'accepted')
  })

  // ── Every route is no-store ────────────────────────────────────────────────

  it('every success answer is private, no-store — the writes too', async () => {
    as(TRAINER)
    const { rels, progs, mine } = await routes()
    const params = { params: Promise.resolve({ traineeId: TRAINEE }) }
    const answers: [string, Response][] = [
      ['relationships GET', await rels.GET()],
      ['relationships POST', await ask('GRD-STRG')],
      ['programs POST', await progs.POST(new Request('http://localhost/x', body(block())), params)],
      ['programs GET', await progs.GET(new Request('http://localhost/x'), params)],
    ]
    as(TRAINEE)
    answers.push(['assigned-to-me GET', await mine.GET()])
    const pendingId = (await pool.query(`SELECT id FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2`, [PENDING, TRAINEE])).rows[0].id
    answers.push(['relationships PATCH', await act(pendingId, 'accept')])
    for (const [name, res] of answers) {
      expect(res.status, name).toBeLessThan(300)
      expect(res.headers.get('Cache-Control'), name).toBe('private, no-store')
    }
  })

  // ── The handshake, the part not covered elsewhere ──────────────────────────

  describe('declining and revoking', () => {
    it('the trainee declines a pending request: the trainer has no access, and may ask again', async () => {
      const pendingId = (await pool.query(`SELECT id FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2`, [PENDING, TRAINEE])).rows[0].id
      as(TRAINEE)
      const res = await act(pendingId, 'revoke')
      expect(res.status).toBe(200)
      expect((await res.json()).relationship.status).toBe('revoked')

      const before = await dump()
      as(PENDING)
      expect((await assign(TRAINEE, block())).status).toBe(403)
      expect(await dump()).toEqual(before)

      // Asking again starts over at pending: still nothing until the trainee accepts.
      expect((await ask('GRD-TRNE')).status).toBe(201)
      expect((await assign(TRAINEE, block())).status).toBe(403)
      expect((await pool.query(`SELECT status FROM trainer_relationships WHERE id = $1`, [pendingId])).rows[0].status).toBe('pending')
    })

    it.each([['the trainee', TRAINEE], ['the trainer', TRAINER]])('%s revokes an accepted relationship and the NEXT request is refused', async (_who, party) => {
      as(TRAINER)
      expect((await assign(TRAINEE, block('Before'))).status).toBe(201)
      as(party)
      expect((await act(accepted, 'revoke')).status).toBe(200)

      const before = await dump()
      as(TRAINER)
      expect((await assign(TRAINEE, block('After'))).status).toBe(403)
      expect((await list(TRAINEE)).status).toBe(403)
      expect(await dump()).toEqual(before)
    })

    it('a revoke never deletes or moves the trainee\'s programs', async () => {
      as(TRAINER)
      const sent = await (await assign(TRAINEE, block('Kept After Revoke'))).json()
      const before = (await dump())
      as(TRAINEE)
      expect((await act(accepted, 'revoke')).status).toBe(200)
      const after = await dump()
      expect(after.programs).toEqual(before.programs)
      expect(after.sessions).toEqual(before.sessions)
      expect(after.exercises).toEqual(before.exercises)
      expect(after.assignments).toEqual(before.assignments)
      expect((await pool.query(`SELECT user_id FROM programs WHERE id = $1`, [sent.program.id])).rows[0].user_id).toBe(TRAINEE)
      // The trainee still sees where it came from.
      const mine = await (await (await routes()).mine.GET()).json()
      expect(mine.assignments.map((a: { programId: string }) => a.programId)).toContain(sent.program.id)
    })

    it('a stranger cannot revoke, accept or even detect someone else\'s relationship', async () => {
      const before = await dump()
      for (const who of [STRANGER, REVOKED]) {
        as(who)
        expect((await act(accepted, 'revoke')).status).toBe(404)
        expect((await act(accepted, 'accept')).status).toBe(404)
      }
      expect(await dump()).toEqual(before)
    })
  })

  // ── Every route as every persona; nothing written when refused ─────────────

  describe('refused personas write nothing', () => {
    const refused: [string, () => string][] = [
      ['a stranger', () => STRANGER],
      ['a pending trainer', () => PENDING],
      ['a revoked trainer', () => REVOKED],
      ['the trainee, in the other direction', () => TRAINEE],
    ]

    it.each(refused)('%s: assigning and listing are the same 403, and the dump is unchanged', async (_n, who) => {
      const before = await dump()
      as(who())
      const target = who() === TRAINEE ? TRAINER : TRAINEE
      const a = await assign(target, block('Refused', { styleId: victimStyle }))
      const l = await list(target)
      expect([a.status, l.status]).toEqual([403, 403])
      expect(await a.json()).toEqual({ error: 'Forbidden' })
      expect(await dump()).toEqual(before)
    })

    it('a nonexistent id gets the identical answer to a real stranger', async () => {
      as(STRANGER)
      const real = await assign(TRAINEE, block())
      const none = await assign('00000000-0000-4000-8000-0000000fe0ff', block())
      expect(none.status).toBe(real.status)
      expect(await none.json()).toEqual(await real.clone().json())
    })

    it('a trainer cannot reach an unrelated user with any id they pass', async () => {
      const before = await dump()
      as(TRAINER)
      // The victim as the target: no relationship, so the guard refuses.
      expect((await assign(VICTIM, block())).status).toBe(403)
      // The victim's style and program ids inside an accepted trainee's program.
      expect((await assign(TRAINEE, block('Steal Style', { styleId: victimStyle }))).status).toBe(400)
      expect((await assign(TRAINEE, block('Steal Style', { styleId: TRAINEE }))).status).toBe(400)
      // Ids the schema has no field for are refused outright.
      const withIds = { program: { ...block().program, id: victimProgram, userId: VICTIM } }
      expect((await assign(TRAINEE, withIds)).status).toBe(400)
      const sessionIds = { program: { name: 'x', sessions: [{ id: victimProgram, name: 'A', exercises: [] }] } }
      expect((await assign(TRAINEE, sessionIds)).status).toBe(400)
      expect(await dump()).toEqual(before)
      expect((await pool.query(`SELECT name, is_active FROM programs WHERE id = $1`, [victimProgram])).rows[0]).toEqual({ name: 'Victim Block', is_active: true })
    })

    it('an accepted trainee whose account is switched off is refused too', async () => {
      const before = await dump()
      as(TRAINER)
      expect((await assign(DORMANT, block())).status).toBe(403)
      expect(await dump()).toEqual(before)
    })
  })

  // ── The write holds on its own: the route guard is not the only one ─────────

  describe('the repository write re-checks the relationship itself', () => {
    const cases: [string, () => [string, string]][] = [
      ['a stranger', () => [STRANGER, TRAINEE]],
      ['a pending trainer', () => [PENDING, TRAINEE]],
      ['a revoked trainer', () => [REVOKED, TRAINEE]],
      ['the wrong direction', () => [TRAINEE, TRAINER]],
      ['yourself', () => [TRAINER, TRAINER]],
      ['an inactive trainee', () => [TRAINER, DORMANT]],
    ]
    it.each(cases)('%s: refused with a 403 and nothing written', async (_n, pair) => {
      const { getRepository } = await import('@/lib/data')
      const repo = await getRepository()
      const input = block('Direct Write', { styleId: undefined }).program
      const before = await dump()
      const [trainerId, traineeId] = pair()
      await expect(repo.assignProgramToTrainee(trainerId, traineeId, input)).rejects.toMatchObject({ status: 403 })
      expect(await dump()).toEqual(before)
    })

    it('a revoke that commits while the assign is waiting wins: 403, and nothing written', async () => {
      const { getRepository } = await import('@/lib/data')
      const repo = await getRepository()
      const before = await dump()

      // A revoke in flight: updated, not yet committed. The assign's share lock on the same row has
      // to wait for it, then see `revoked`.
      const revoker = await pool.connect()
      await revoker.query('BEGIN')
      await revoker.query(`UPDATE trainer_relationships SET status = 'revoked' WHERE id = $1`, [accepted])
      let settled = false
      const racing = repo.assignProgramToTrainee(TRAINER, TRAINEE, block('Racing').program).then(
        () => { settled = true; return 'assigned' }, (e: { status?: number }) => { settled = true; return e.status })
      await new Promise(r => setTimeout(r, 400))
      expect(settled, 'the assign must wait for the revoke, not slip past it').toBe(false)
      await revoker.query('COMMIT')
      revoker.release()

      expect(await racing).toBe(403)
      const after = await dump()
      for (const k of ['programs', 'sessions', 'exercises', 'styles', 'styleSets', 'assignments'] as const) {
        expect(after[k], k).toEqual(before[k])
      }
      expect(after.relationships.find(r => r.id === accepted)?.status).toBe('revoked')
    })
  })

  // ── Rate limits: the real limiter, not a mock ──────────────────────────────

  describe('rate limits', () => {
    it('asking for trainees is 10 per 15 minutes per user, answers or not', async () => {
      const { rels } = await routes()
      as(STRANGER)
      const statuses: number[] = []
      for (let i = 0; i < 12; i++) {
        statuses.push((await rels.POST(new Request('http://localhost/x', body({ emailOrCode: `NOPE-${i}` })))).status)
      }
      expect(statuses.slice(0, 10).every(s => s === 404)).toBe(true)
      expect(statuses.slice(10)).toEqual([429, 429])
    })
  })
})
