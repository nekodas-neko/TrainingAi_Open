// #4877. Installed phones read the trainer routes. These are the answers for trainer links as raw
// text, key order included. The file uses nothing added by #4877, so it runs unchanged on the code
// before it: that is what "the same bytes" is checked against. Ids and times the server makes up are
// replaced; everything seeded here is fixed. Real Postgres, skipped without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const COACH = '48770000-0000-4000-8000-0000000000b1'
const PUPIL = '48770000-0000-4000-8000-0000000000b2'
const ASKER = '48770000-0000-4000-8000-0000000000b3'
const ASKED = '48770000-0000-4000-8000-0000000000b4'
const ALL = [COACH, PUPIL, ASKER, ASKED]
const ON = '48770000-0000-4000-8000-0000000000c1'
const OUT = '48770000-0000-4000-8000-0000000000c2'
const IN = '48770000-0000-4000-8000-0000000000c3'
const PROGRAM = '48770000-0000-4000-8000-0000000000d1'
const ASSIGNMENT = '48770000-0000-4000-8000-0000000000e1'
const AT = '2026-03-04T02:00:00.000Z'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const SEEDED = new Set([...ALL, ON, OUT, IN, PROGRAM, ASSIGNMENT])
const stable = (text: string) => text
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, id => (SEEDED.has(id) ? id : '<id>'))
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, at => (at === AT ? at : '<now>'))

describe.skipIf(!canRun)('trainer answers, byte for byte (#4877)', () => {
  let pool: import('pg').Pool
  const clean = () => pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ALL])

  const req = (body?: unknown) => new Request('http://localhost/x', body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  async function answer(as: string, res: () => Promise<Response>) {
    state.user = as
    const r = await res()
    return `${r.status} ${stable(await r.text())}`
  }
  const routes = async () => ({
    rels: await import('@/app/api/trainer/relationships/route'),
    held: await import('@/app/api/trainer/relationships/held/route'),
    relId: await import('@/app/api/trainer/relationships/[id]/route'),
    progs: await import('@/app/api/trainer/trainees/[traineeId]/programs/route'),
    mine: await import('@/app/api/trainer/assigned-to-me/route'),
  })
  // `GET` took no request before #4877; passing one is harmless there.
  const get = (handler: unknown) => (handler as (r: Request) => Promise<Response>)(req())
  const patch = async (id: string, action: string) =>
    (await routes()).relId.PATCH(req({ action }), { params: Promise.resolve({ id }) })

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
  })
  beforeEach(async () => {
    await clean()
    for (const [id, who] of [[COACH, 'Casey'], [PUPIL, 'Pat'], [ASKER, 'Ash'], [ASKED, 'Robin']]) {
      await pool.query(
        `INSERT INTO users (id, email, name, display_name, timezone, is_active)
         VALUES ($1, $2, $3, $3, 'Australia/Brisbane', true)`, [id, `${who.toLowerCase()}-4877b@example.com`, who])
    }
    for (const [id, trainer, trainee, status] of [[ON, COACH, PUPIL, 'accepted'], [OUT, COACH, ASKED, 'pending'], [IN, ASKER, PUPIL, 'pending']]) {
      await pool.query(
        `INSERT INTO trainer_relationships (id, trainer_id, trainee_id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::timestamptz + ($6 || ' seconds')::interval, $5)`, [id, trainer, trainee, status, AT, id === OUT ? 1 : 0])
    }
    await pool.query(`INSERT INTO programs (id, user_id, name) VALUES ($1, $2, 'Block A')`, [PROGRAM, PUPIL])
    await pool.query(
      `INSERT INTO trainer_program_assignments (id, relationship_id, program_id, created_at) VALUES ($1, $2, $3, $4)`,
      [ASSIGNMENT, ON, PROGRAM, AT])
  })
  afterAll(async () => { if (canRun) await clean() })

  it('lists, for both sides', async () => {
    const { rels } = await routes()
    expect(await answer(COACH, () => get(rels.GET))).toBe(
      `200 {"asTrainer":[{"id":"${OUT}","trainerId":"${COACH}","traineeId":null,"status":"pending","createdAt":"<now>","updatedAt":"${AT}","otherUser":{"id":null,"displayName":null,"name":null,"avatar":null}},{"id":"${ON}","trainerId":"${COACH}","traineeId":"${PUPIL}","status":"accepted","createdAt":"${AT}","updatedAt":"${AT}","otherUser":{"id":"${PUPIL}","displayName":"Pat","name":"Pat","avatar":null}}],"asTrainee":[]}`
    )
    expect(await answer(PUPIL, () => get(rels.GET))).toContain(
      `{"id":"${ON}","trainerId":"${COACH}","traineeId":"${PUPIL}","status":"accepted","createdAt":"${AT}","updatedAt":"${AT}","otherUser":{"id":"${COACH}","displayName":"Casey","name":"Casey","avatar":null}}`)
  })

  it('lists what was sent and received', async () => {
    const { progs, mine } = await routes()
    expect(await answer(PUPIL, () => get(mine.GET))).toBe(
      `200 {"assignments":[{"assignmentId":"${ASSIGNMENT}","programId":"${PROGRAM}","name":"Block A","isActive":false,"assignedAt":"${AT}","trainer":{"id":"${COACH}","displayName":"Casey","name":"Casey","avatar":null}}]}`)
    expect(await answer(COACH, () => progs.GET(req(), { params: Promise.resolve({ traineeId: PUPIL }) }))).toBe(
      `200 {"programs":[{"assignmentId":"${ASSIGNMENT}","programId":"${PROGRAM}","name":"Block A","isActive":false,"sessionCount":0,"assignedAt":"${AT}"}]}`)
  })

  it('accepts, ends and says what is still on', async () => {
    const { held } = await routes()
    expect(await answer(COACH, () => held.POST(req({ relationships: [{ id: ON, otherUserId: PUPIL }] })))).toBe(
      `200 {"userId":"${COACH}","relationships":[{"id":"${ON}","state":"active","since":"${AT}"}]}`)
    expect(await answer(PUPIL, () => patch(IN, 'accept'))).toBe(
      `200 {"relationship":{"id":"${IN}","trainerId":"${ASKER}","traineeId":"${PUPIL}","status":"accepted","createdAt":"${AT}","updatedAt":"<now>","otherUser":{"id":"${ASKER}","displayName":"Ash","name":"Ash","avatar":null}}}`)
    expect(await answer(PUPIL, () => patch(ON, 'revoke'))).toBe(
      `200 {"relationship":{"id":"${ON}","trainerId":"${COACH}","traineeId":"${PUPIL}","status":"revoked","createdAt":"${AT}","updatedAt":"<now>","otherUser":{"id":"${COACH}","displayName":"Casey","name":"Casey","avatar":null}}}`)
    expect(await answer(PUPIL, () => patch(ON, 'revoke'))).toBe('404 {"error":"Relationship not found"}')
    expect(await answer(PUPIL, () => patch(OUT, 'accept'))).toBe('404 {"error":"Request not found"}')
  })

  it('sends a program, and asks', async () => {
    const { progs, rels } = await routes()
    const body = { program: { name: 'Block B', sessions: [{ name: 'Upper', exercises: [{ exerciseName: 'Bench Press' }] }] } }
    const send = () => progs.POST(req(body), { params: Promise.resolve({ traineeId: PUPIL }) })
    const sent = await answer(COACH, send)
    expect(sent).toContain('201 {"ok":true,"assignmentId":"<id>","program":{"id":"<id>","userId":"' + PUPIL + '","name":"Block B","isActive":false')
    expect(await answer(COACH, send)).toBe('409 {"error":"A program named \\"Block B\\" already exists. Use a different name."}')
    expect(await answer(ASKED, send)).toBe('403 {"error":"Forbidden"}')
    expect(await answer(COACH, () => rels.POST(req({ emailOrCode: 'nobody-4877@example.com' })))).toBe(
      '202 {"message":"If that account exists, the request was sent or is already there"}')
  })
})
