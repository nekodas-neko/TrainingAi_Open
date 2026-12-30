// #4877. A programs-only link gives one right, to send a program to the friend who accepted it.
// Driven through the real routes against a real Postgres; only the session and the rate limiter are
// stubbed. Every refusal is checked for its status and for having written nothing.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const SENDER = '48770000-0000-4000-8000-0000000000a1'
const FRIEND = '48770000-0000-4000-8000-0000000000a2'
const STRANGER = '48770000-0000-4000-8000-0000000000a3'
const ALL = [SENDER, FRIEND, STRANGER]
const NOBODY = '48770000-0000-4000-8000-0000000000ff'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null, limitOk: true, keys: [] as string[] } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (key: string) => { state.keys.push(key); return state.limitOk } }))

const program = (name = 'Friend Block') => ({
  program: { name, sessions: [{ name: 'Upper', exercises: [{ exerciseName: 'Bench Press' }] }] },
})

describe.skipIf(!canRun)('programs-only links (#4877)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  const rows = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows
  const links = () => rows(
    `SELECT trainer_id AS "from", trainee_id AS "to", kind, status FROM trainer_relationships
     WHERE trainer_id = ANY($1::uuid[]) ORDER BY kind, trainer_id`, [ALL])
  const programsOf = async (id: string) =>
    (await rows('SELECT name, is_active FROM programs WHERE user_id = $1 ORDER BY name', [id]))
  const clean = () => pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ALL])

  async function routes() {
    return {
      ask: await import('@/app/api/trainer/program-links/route'),
      rels: await import('@/app/api/trainer/relationships/route'),
      relId: await import('@/app/api/trainer/relationships/[id]/route'),
      held: await import('@/app/api/trainer/relationships/held/route'),
      progs: await import('@/app/api/trainer/trainees/[traineeId]/programs/route'),
      mine: await import('@/app/api/trainer/assigned-to-me/route'),
    }
  }
  const URL_OLD = 'http://localhost/x'
  const URL_NEW = 'http://localhost/x?include=programs'
  const req = (url: string, body?: unknown) => new Request(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  async function answer(as: string, res: () => Promise<Response>) {
    state.user = as
    const r = await res()
    return { status: r.status, body: await r.json() }
  }
  const ask = (as: string, friendId: unknown, extra: Record<string, unknown> = {}) =>
    answer(as, async () => (await routes()).ask.POST(req(URL_OLD, { friendId, ...extra })))
  const askTrainee = (as: string, emailOrCode: string, extra: Record<string, unknown> = {}) =>
    answer(as, async () => (await routes()).rels.POST(req(URL_OLD, { emailOrCode, ...extra })))
  const patch = (as: string, id: string, action: string, url = URL_NEW, extra: Record<string, unknown> = {}) =>
    answer(as, async () => (await routes()).relId.PATCH(req(url, { action, ...extra }), { params: Promise.resolve({ id }) }))
  const list = (as: string, url = URL_NEW) => answer(as, async () => (await routes()).rels.GET(req(url)))
  const received = (as: string, url = URL_NEW) => answer(as, async () => (await routes()).mine.GET(req(url)))
  const send = (as: string, to: string, body: unknown = program()) =>
    answer(as, async () => (await routes()).progs.POST(req(URL_OLD, body), { params: Promise.resolve({ traineeId: to }) }))
  const sentList = (as: string, to: string) =>
    answer(as, async () => (await routes()).progs.GET(req(URL_NEW), { params: Promise.resolve({ traineeId: to }) }))

  async function befriend(a: string, b: string) {
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')`, [a, b])
  }
  const friendshipId = async () => (await rows(
    'SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2', [SENDER, FRIEND]))[0].id as string
  const linkId = async (from: string, to: string, kind = 'programs') => (await rows(
    'SELECT id FROM trainer_relationships WHERE trainer_id = $1 AND trainee_id = $2 AND kind = $3', [from, to, kind]))[0].id as string
  async function accepted(from = SENDER, to = FRIEND) {
    await ask(from, to)
    const id = await linkId(from, to)
    expect((await patch(to, id, 'accept')).status).toBe(200)
    return id
  }
  async function trainerLink(from = SENDER, to = FRIEND, status = 'accepted') {
    return (await rows(
      'INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, $3) RETURNING id',
      [from, to, status]))[0].id as string
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
  })
  beforeEach(async () => {
    await clean()
    state.limitOk = true
    state.keys = []
    for (const [id, who] of [[SENDER, 'Sam'], [FRIEND, 'Fran'], [STRANGER, 'Sky']]) {
      await pool.query(
        `INSERT INTO users (id, email, name, display_name, timezone, is_active)
         VALUES ($1, $2, $3, $3, 'Australia/Brisbane', true)`, [id, `${who.toLowerCase()}-4877@example.com`, who])
    }
    await befriend(SENDER, FRIEND)
  })
  afterAll(async () => { if (canRun) await clean() })

  describe('asking and accepting', () => {
    it('asks a friend, who accepts, and can then be sent a program that arrives switched off', async () => {
      expect((await ask(SENDER, FRIEND)).status).toBe(202)
      expect(await links()).toEqual([{ from: SENDER, to: FRIEND, kind: 'programs', status: 'pending' }])
      expect((await send(SENDER, FRIEND)).status).toBe(403)

      const id = await linkId(SENDER, FRIEND)
      expect((await list(FRIEND)).body.programLinks.receiving).toMatchObject(
        [{ id, kind: 'programs', senderId: SENDER, receiverId: FRIEND, status: 'pending', otherUser: { id: SENDER, displayName: 'Sam' } }])
      expect((await list(SENDER)).body.programLinks.sending).toMatchObject(
        [{ id, status: 'pending', otherUser: { id: FRIEND, displayName: 'Fran' } }])
      expect((await patch(FRIEND, id, 'accept')).body.programLink).toMatchObject({ id, status: 'accepted' })

      const sent = await send(SENDER, FRIEND)
      expect(sent.status).toBe(201)
      expect(Object.keys(sent.body)).toEqual(['ok', 'assignmentId'])
      expect(await programsOf(FRIEND)).toEqual([{ name: 'Friend Block', is_active: false }])
    })

    it('refuses a non-friend, a pending friend and an unknown id with one answer, writing nothing', async () => {
      const stranger = await ask(SENDER, STRANGER)
      expect(stranger).toEqual({ status: 403, body: { error: 'Forbidden' } })
      expect(await ask(SENDER, NOBODY)).toEqual(stranger)
      await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending')`, [SENDER, STRANGER])
      expect(await ask(SENDER, STRANGER)).toEqual(stranger)
      expect(await ask(STRANGER, SENDER)).toEqual(stranger)
      expect((await ask(SENDER, SENDER)).status).toBe(400)
      expect(await links()).toEqual([])
    })

    it('takes a friend id and nothing else: no kind, no status, on either request route', async () => {
      expect((await ask(SENDER, FRIEND, { kind: 'trainer' })).status).toBe(400)
      expect((await ask(SENDER, FRIEND, { status: 'accepted' })).status).toBe(400)
      expect((await ask(SENDER, 'not-a-uuid')).status).toBe(400)
      expect((await askTrainee(SENDER, 'fran-4877@example.com', { kind: 'programs' })).status).toBe(400)
      expect(await links()).toEqual([])
      await ask(SENDER, FRIEND)
      const id = await linkId(SENDER, FRIEND)
      expect((await patch(FRIEND, id, 'accept', URL_NEW, { kind: 'trainer' })).status).toBe(400)
      expect((await links())[0]).toMatchObject({ kind: 'programs', status: 'pending' })
    })

    it('lets only the receiver accept, never the sender or a third person', async () => {
      await ask(SENDER, FRIEND)
      const id = await linkId(SENDER, FRIEND)
      for (const who of [SENDER, STRANGER]) expect((await patch(who, id, 'accept')).status).toBe(404)
      expect((await patch(STRANGER, id, 'revoke')).status).toBe(404)
      expect((await links())[0].status).toBe('pending')
    })

    it('does not let a friend of both accept for the receiver', async () => {
      await befriend(STRANGER, SENDER)
      await befriend(STRANGER, FRIEND)
      await ask(SENDER, FRIEND)
      const id = await linkId(SENDER, FRIEND)
      expect((await patch(STRANGER, id, 'accept')).status).toBe(404)
      await expect(repo.acceptProgramLink(id, STRANGER)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await links())[0].status).toBe('pending')
    })

    it('is one way, and each direction is asked for and accepted on its own', async () => {
      await accepted()
      expect((await send(FRIEND, SENDER)).status).toBe(403)
      await accepted(FRIEND, SENDER)
      expect((await send(FRIEND, SENDER)).status).toBe(201)
      expect(await links()).toHaveLength(2)
    })

    it('answers a repeat the same, and does not ask again within the cool-off', async () => {
      const first = await ask(SENDER, FRIEND)
      expect(await ask(SENDER, FRIEND)).toEqual(first)
      const id = await linkId(SENDER, FRIEND)
      expect((await patch(FRIEND, id, 'revoke')).status).toBe(200)
      expect(await ask(SENDER, FRIEND)).toEqual(first)
      expect((await links())[0].status).toBe('revoked')
      await pool.query(`UPDATE trainer_relationships SET updated_at = now() - interval '15 days' WHERE id = $1`, [id])
      await ask(SENDER, FRIEND)
      expect((await links())[0].status).toBe('pending')
    })

    it('makes one row from requests made at the same moment', async () => {
      state.user = SENDER
      const { ask: route } = await routes()
      const answers = await Promise.all(Array.from({ length: 6 }, () => route.POST(req(URL_OLD, { friendId: FRIEND }))))
      expect(answers.map(a => a.status)).toEqual(Array(6).fill(202))
      expect(await links()).toHaveLength(1)
    })

    it('rate limits and requires a session', async () => {
      state.limitOk = false
      expect((await ask(SENDER, FRIEND)).status).toBe(429)
      expect(state.keys).toEqual([`trainer-program-link:${SENDER}`])
      state.limitOk = true
      state.user = null
      expect((await (await routes()).ask.POST(req(URL_OLD, { friendId: FRIEND }))).status).toBe(401)
      expect(await links()).toEqual([])
    })
  })

  describe('a programs link is not a trainer link', () => {
    it('opens no trainer read and no trainer list', async () => {
      const id = await accepted()
      await send(SENDER, FRIEND)
      expect((await sentList(SENDER, FRIEND)).status).toBe(403)
      await expect(repo.listProgramsAssignedBy(SENDER, FRIEND)).rejects.toMatchObject({ status: 403 })
      expect(await repo.acceptedTrainerRelationshipId(SENDER, FRIEND)).toBeNull()
      for (const who of [SENDER, FRIEND]) {
        expect(await repo.listTrainerRelationships(who)).toEqual({ asTrainer: [], asTrainee: [] })
      }
      expect(await repo.listProgramsAssignedTo(FRIEND)).toEqual([])
      // The held check is about trainer notes: this id answers like one that is not the caller's.
      const { held } = await routes()
      await patch(SENDER, id, 'revoke')
      expect((await answer(SENDER, () => held.POST(req(URL_OLD, { relationships: [{ id, otherUserId: FRIEND }] })))).body.relationships)
        .toEqual([{ id, state: 'active', since: null }])
    })

    it('cannot be accepted or ended by the trainer functions', async () => {
      await ask(SENDER, FRIEND)
      const id = await linkId(SENDER, FRIEND)
      await expect(repo.acceptTrainer(id, FRIEND)).rejects.toMatchObject({ name: 'NotFoundError' })
      await expect(repo.revokeTrainerRelationship(id, FRIEND)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await links())[0].status).toBe('pending')
    })

    it('and a trainer link cannot be accepted or ended by the programs functions', async () => {
      const id = await trainerLink(SENDER, FRIEND, 'pending')
      await expect(repo.acceptProgramLink(id, FRIEND)).rejects.toMatchObject({ name: 'NotFoundError' })
      await expect(repo.revokeProgramLink(id, FRIEND)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await links())[0]).toMatchObject({ kind: 'trainer', status: 'pending' })
    })

    it('the database holds only the two kinds, one row of each per pair and direction', async () => {
      await expect(pool.query(
        `INSERT INTO trainer_relationships (trainer_id, trainee_id, status, kind) VALUES ($1, $2, 'accepted', 'coach')`, [SENDER, FRIEND],
      )).rejects.toMatchObject({ code: '23514', constraint: 'trainer_relationships_kind_check' })
      await expect(pool.query(
        `INSERT INTO trainer_relationships (trainer_id, trainee_id, status, kind) VALUES ($1, $2, 'accepted', NULL)`, [SENDER, FRIEND],
      )).rejects.toMatchObject({ code: '23502' })
      expect((await rows(
        'INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, $3) RETURNING kind',
        [SENDER, FRIEND, 'pending']))[0].kind).toBe('trainer')
      await expect(trainerLink()).rejects.toMatchObject({ code: '23505', constraint: 'trainer_relationships_pair_kind_key' })
    })
  })

  describe('both kinds between the same two people', () => {
    it('refuses a programs request to someone already being trained, saying why', async () => {
      await trainerLink()
      expect(await ask(SENDER, FRIEND)).toEqual(
        { status: 409, body: { error: 'You already train this person, so you can send them programs now.' } })
      expect(await links()).toHaveLength(1)
      // The other direction is a different right.
      expect((await ask(FRIEND, SENDER)).status).toBe(202)
    })

    it('answers as usual while a trainer request is only pending, so the answer names nobody', async () => {
      await trainerLink(SENDER, FRIEND, 'pending')
      expect((await ask(SENDER, FRIEND)).status).toBe(202)
      expect(await links()).toEqual([
        { from: SENDER, to: FRIEND, kind: 'programs', status: 'pending' },
        { from: SENDER, to: FRIEND, kind: 'trainer', status: 'pending' },
      ])
    })

    it('accepting one kind leaves the other as it was, and reopens nothing', async () => {
      const ended = await trainerLink(SENDER, FRIEND, 'revoked')
      await accepted()
      expect((await rows('SELECT status FROM trainer_relationships WHERE id = $1', [ended]))[0].status).toBe('revoked')
      expect((await patch(FRIEND, ended, 'accept')).status).toBe(404)

      await askTrainee(FRIEND, 'sam-4877@example.com')
      await ask(FRIEND, SENDER)
      expect((await patch(SENDER, await linkId(FRIEND, SENDER, 'trainer'), 'accept')).status).toBe(200)
      expect(await links()).toContainEqual({ from: FRIEND, to: SENDER, kind: 'programs', status: 'pending' })
    })

    it('a trainer request to a programs receiver adds its own row and leaves the programs one', async () => {
      await accepted()
      await askTrainee(SENDER, 'fran-4877@example.com')
      expect(await links()).toEqual([
        { from: SENDER, to: FRIEND, kind: 'programs', status: 'accepted' },
        { from: SENDER, to: FRIEND, kind: 'trainer', status: 'pending' },
      ])
      // Cancelling or declining that request takes no permission already given.
      await patch(FRIEND, await linkId(SENDER, FRIEND, 'trainer'), 'revoke')
      expect((await send(SENDER, FRIEND)).status).toBe(201)
    })

    it('ending an accepted trainer link ends the programs link that way, and only that way', async () => {
      await accepted()
      await accepted(FRIEND, SENDER)
      const trainer = await trainerLink()
      expect((await patch(FRIEND, trainer, 'revoke', URL_OLD)).status).toBe(200)
      expect((await send(SENDER, FRIEND)).status).toBe(403)
      expect((await send(FRIEND, SENDER)).status).toBe(201)
    })

    it('ending a programs link leaves a trainer link alone', async () => {
      const id = await accepted()
      await trainerLink()
      await patch(FRIEND, id, 'revoke')
      const sent = await send(SENDER, FRIEND)
      expect(sent.status).toBe(201)
      expect(sent.body.program.name).toBe('Friend Block')
    })
  })

  describe('what an app without programs links sees', () => {
    it('gets the same trainer answers whether or not programs links exist', async () => {
      await trainerLink(FRIEND, SENDER)
      await send(FRIEND, SENDER, program('Coach Block'))
      const before = [await list(SENDER, URL_OLD), await received(SENDER, URL_OLD), await list(FRIEND, URL_OLD)]

      // Programs links in every direction and state, and a program sent over two of them.
      await accepted()
      await send(SENDER, FRIEND)
      await pool.query(
        `INSERT INTO trainer_relationships (trainer_id, trainee_id, status, kind) VALUES ($1, $2, 'pending', 'programs')`, [FRIEND, SENDER])
      await befriend(STRANGER, SENDER)
      await accepted(STRANGER, SENDER)
      expect((await send(STRANGER, SENDER)).status).toBe(201)
      await ask(SENDER, STRANGER)
      expect(await links()).toHaveLength(5)
      expect([await list(SENDER, URL_OLD), await received(SENDER, URL_OLD), await list(FRIEND, URL_OLD)]).toEqual(before)
      expect(Object.keys((await list(SENDER, URL_OLD)).body)).toEqual(['asTrainer', 'asTrainee'])
    })

    it('cannot accept or end a programs link', async () => {
      await ask(SENDER, FRIEND)
      const id = await linkId(SENDER, FRIEND)
      for (const action of ['accept', 'revoke']) {
        expect((await patch(FRIEND, id, action, URL_OLD)).status).toBe(404)
        expect((await patch(FRIEND, id, action, 'http://localhost/x?include=other')).status).toBe(404)
      }
      expect((await links())[0].status).toBe('pending')
    })

    it('keeps the trainer arrays free of programs links for a new app too', async () => {
      await accepted()
      const { body } = await list(FRIEND)
      expect(body.asTrainee).toEqual([])
      expect(body.asTrainer).toEqual([])
    })

    it('lists a friend\'s program only when asked, apart from trainers\' programs', async () => {
      await accepted()
      await send(SENDER, FRIEND)
      expect((await received(FRIEND, URL_OLD)).body).toEqual({ assignments: [] })
      const { body } = await received(FRIEND)
      expect(body.assignments).toEqual([])
      expect(body.fromFriends).toMatchObject([{ name: 'Friend Block', isActive: false, sender: { id: SENDER, displayName: 'Sam' } }])
      expect(body.fromFriends[0]).not.toHaveProperty('trainer')
    })
  })

  describe('a program that was deleted', () => {
    it('leaves the friends\' list, and the trainer list keeps it as before', async () => {
      await accepted()
      await send(SENDER, FRIEND)
      await pool.query('UPDATE programs SET deleted_at = now() WHERE user_id = $1', [FRIEND])
      expect((await received(FRIEND)).body.fromFriends).toEqual([])
      expect((await repo.listProgramsAssignedTo(FRIEND))).toEqual([])
      await pool.query(`UPDATE trainer_relationships SET kind = 'trainer' WHERE trainee_id = $1`, [FRIEND])
      expect((await repo.listProgramsAssignedTo(FRIEND))).toHaveLength(1)
    })
  })

  describe('after the right ends', () => {
    it.each([['the sender', SENDER], ['the receiver', FRIEND]])('removing the friend, by %s, ends it both ways for good', async (_who, by) => {
      await accepted()
      await accepted(FRIEND, SENDER)
      await send(SENDER, FRIEND)
      await repo.removeFriend(await friendshipId(), by)
      expect((await send(SENDER, FRIEND)).status).toBe(403)
      expect((await send(FRIEND, SENDER)).status).toBe(403)
      expect((await ask(SENDER, FRIEND)).status).toBe(403)
      // The program stays theirs; the sender is no longer named beside it.
      expect(await programsOf(FRIEND)).toHaveLength(1)
      expect((await received(FRIEND)).body.fromFriends[0].sender).toEqual({ id: null, displayName: null, name: null, avatar: null })
      // Friends again: the old permission does not come back.
      await befriend(SENDER, FRIEND)
      expect((await send(SENDER, FRIEND)).status).toBe(403)
    })

    it('checks the friendship at the moment of sending and of accepting, whatever the link says', async () => {
      const id = await accepted()
      await ask(FRIEND, SENDER)
      await pool.query('DELETE FROM friendships WHERE requester_id = $1', [SENDER])
      expect((await send(SENDER, FRIEND)).status).toBe(403)
      await expect(repo.assignProgramToTrainee(SENDER, FRIEND, program().program as never)).rejects.toMatchObject({ status: 403 })
      expect((await patch(SENDER, await linkId(FRIEND, SENDER), 'accept')).status).toBe(404)
      expect((await rows('SELECT status FROM trainer_relationships WHERE id = $1', [id]))[0].status).toBe('accepted')
      expect(await programsOf(FRIEND)).toEqual([])
    })

    it('either side can end it, and nothing more can be sent', async () => {
      for (const by of [SENDER, FRIEND]) {
        await pool.query('DELETE FROM trainer_relationships WHERE trainer_id = $1', [SENDER])
        const id = await accepted()
        expect((await patch(by, id, 'revoke')).body.programLink.status).toBe('revoked')
        expect((await send(SENDER, FRIEND)).status).toBe(403)
      }
    })

    it('never sends after an unfriend made at the same moment', async () => {
      await accepted()
      const id = await friendshipId()
      const [sent] = await Promise.all([
        repo.assignProgramToTrainee(SENDER, FRIEND, program().program as never).then(() => 'sent', () => 'refused'),
        repo.removeFriend(id, FRIEND),
      ])
      expect(await programsOf(FRIEND)).toHaveLength(sent === 'sent' ? 1 : 0)
      expect((await send(SENDER, FRIEND, program('Later'))).status).toBe(403)
    })

    it('leaves no live link after an ask and an unfriend made at the same moment', async () => {
      await Promise.all([ask(SENDER, FRIEND), repo.removeFriend(await friendshipId(), FRIEND)])
      expect((await links()).filter(l => l.status !== 'revoked')).toEqual([])
    })

    it('a switched-off account can neither send nor be sent to', async () => {
      await accepted()
      for (const off of [SENDER, FRIEND]) {
        await pool.query('UPDATE users SET is_active = false WHERE id = $1', [off])
        expect((await send(SENDER, FRIEND)).status).toBe(403)
        await pool.query('UPDATE users SET is_active = true WHERE id = $1', [off])
      }
    })

    it('deleting the sender removes the link and leaves the program with the friend', async () => {
      await accepted()
      await send(SENDER, FRIEND)
      expect((await repo.deleteAccount(SENDER)).deleted).toBe(true)
      expect(await rows('SELECT 1 FROM trainer_relationships WHERE trainee_id = $1', [FRIEND])).toEqual([])
      expect(await programsOf(FRIEND)).toEqual([{ name: 'Friend Block', is_active: false }])
      expect((await received(FRIEND)).body).toEqual({ assignments: [], fromFriends: [] })
    })

    it('deleting the receiver leaves nothing to send to', async () => {
      await accepted()
      expect((await repo.deleteAccount(FRIEND)).deleted).toBe(true)
      expect(await links()).toEqual([])
      expect((await send(SENDER, FRIEND)).status).toBe(403)
    })
  })

  describe('the sender learns nothing about the friend', () => {
    it('sends under a numbered name when the friend already uses that one, and answers the same', async () => {
      await accepted()
      await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Friend Block')`, [FRIEND])
      const clash = await send(SENDER, FRIEND)
      const free = await send(SENDER, FRIEND, program('Free Name'))
      expect(clash.status).toBe(201)
      expect(Object.keys(clash.body)).toEqual(Object.keys(free.body))
      expect((await programsOf(FRIEND)).map(p => p.name)).toEqual(['Free Name', 'Friend Block', 'Friend Block (2)'])
      await send(SENDER, FRIEND)
      expect((await programsOf(FRIEND)).map(p => p.name)).toContain('Friend Block (3)')
    })

    it('keeps a numbered name within the length a name may have', async () => {
      await accepted()
      const long = 'x'.repeat(200)
      await send(SENDER, FRIEND, program(long))
      expect((await send(SENDER, FRIEND, program(long))).status).toBe(201)
      expect((await programsOf(FRIEND)).map(p => p.name.length)).toEqual([200, 200])
    })

    it('limits by what was sent in 30 days, so the friend deleting one frees nothing', async () => {
      await accepted()
      for (let i = 0; i < 10; i++) expect((await send(SENDER, FRIEND, program(`P${i}`))).status).toBe(201)
      const full = await send(SENDER, FRIEND, program('P10'))
      expect(full.status).toBe(409)
      await pool.query('UPDATE programs SET deleted_at = now() WHERE user_id = $1', [FRIEND])
      expect(await send(SENDER, FRIEND, program('P10'))).toEqual(full)
      await pool.query(
        `UPDATE trainer_program_assignments SET created_at = now() - interval '31 days'
         WHERE relationship_id = $1`, [await linkId(SENDER, FRIEND)])
      expect((await send(SENDER, FRIEND, program('P10'))).status).toBe(201)
    })

    it('cannot pass the limit with sends made at the same moment', async () => {
      await accepted()
      const results = await Promise.allSettled(Array.from({ length: 14 }, (_, i) =>
        repo.assignProgramToTrainee(SENDER, FRIEND, program(`Q${i}`).program as never)))
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(10)
      expect(await programsOf(FRIEND)).toHaveLength(10)
    })

    it('keeps the body checks and the send rate limit', async () => {
      await accepted()
      expect((await send(SENDER, FRIEND, { program: { ...program().program, isActive: true } })).status).toBe(400)
      state.keys = []
      state.limitOk = false
      expect((await send(SENDER, FRIEND)).status).toBe(429)
      expect(state.keys).toEqual([`trainer-assign:${SENDER}`])
      expect(await programsOf(FRIEND)).toEqual([])
    })
  })
})
