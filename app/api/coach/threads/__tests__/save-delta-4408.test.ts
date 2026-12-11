// #4408 on the route: the save answers with the revision, takes a delta, refuses a copy it does not
// hold with 409, and reads and writes only the signed-in user's threads. Real rows. Needs DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { buildDelta, messageFingerprint } from '@trainingai/shared/coach/delta'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000440831'
const OTHER = '00000000-0000-4000-8000-000000440832'
const state = vi.hoisted(() => ({ user: '' }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: state.user } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const msg = (role: string, text: string) => ({ role, parts: [{ type: 'text', text }] })
const talk = (n: number) => Array.from({ length: n }, (_, i) => msg(i % 2 ? 'assistant' : 'user', `Made-up line ${i}`))

async function post(body: unknown) {
  const { POST } = await import('@/app/api/coach/threads/route')
  return POST(new Request('http://localhost/api/coach/threads', { method: 'POST', body: JSON.stringify(body) }))
}
async function get(threadId: string) {
  const { GET } = await import('@/app/api/coach/threads/route')
  return GET(new Request(`http://localhost/api/coach/threads?threadId=${threadId}`))
}

describe.skipIf(!canRun)('/api/coach/threads save and read (#4408)', () => {
  beforeAll(async () => {
    const { getDb, ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    for (const [id, tag] of [[ME, 'a'], [OTHER, 'b']]) {
      await getDb().execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${id}, ${`route-4408-${tag}@example.com`}, 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
    }
  })
  afterAll(async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    await getDb().execute(sql`DELETE FROM users WHERE id IN (${ME}, ${OTHER})`)
  })
  beforeEach(() => { state.user = ME })

  it('a full save answers with the thread id and its revision; reading the thread gives the same revision', async () => {
    const res = await post({ threadId: null, messages: talk(4) })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const { threadId, revision } = await res.json()
    const read = await get(threadId)
    expect(read.headers.get('cache-control')).toBe('private, no-store')
    expect(await read.json()).toEqual({ messages: talk(4), revision })
  })

  it('takes a delta against the revision it gave, and answers with the next one', async () => {
    const { threadId, revision } = await (await post({ threadId: null, messages: talk(4) })).json()
    const next = [...talk(4), msg('user', 'one more')]
    const res = await post(buildDelta(next, { threadId, revision, fingerprints: talk(4).map(messageFingerprint) }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.threadId).toBe(threadId)
    expect(body.revision).not.toBe(revision)
    expect((await (await get(threadId)).json()).messages).toEqual(next)
  })

  it('answers 409 for a stale revision, and for another account\'s thread, and saves nothing', async () => {
    const { threadId, revision } = await (await post({ threadId: null, messages: talk(4) })).json()
    const held = { threadId, revision, fingerprints: talk(4).map(messageFingerprint) }
    const delta = buildDelta([...talk(4), msg('user', 'x')], held)

    const stale = await post({ ...delta, base: { ...delta.base, revision: '2020-01-01T00:00:00.000Z' } })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ error: 'coach_thread_mismatch' })
    expect(stale.headers.get('cache-control')).toBe('private, no-store')

    state.user = OTHER
    expect((await post(delta)).status).toBe(409)
    expect((await get(threadId)).status).toBe(404)
    state.user = ME
    expect((await (await get(threadId)).json()).messages).toEqual(talk(4))
  })

  it('refreshes the title when a delta changes the first message', async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const title = async (id: string) =>
      (await getDb().execute(sql`SELECT title FROM coach_threads WHERE id = ${id}`)).rows[0].title
    const { threadId, revision } = await (await post({ threadId: null, messages: talk(4) })).json()
    expect(await title(threadId)).toBe('Made-up line 0')
    const next = talk(4).map((m, i) => (i === 0 ? msg('user', 'Reworded opener') : m))
    const delta = buildDelta(next, { threadId, revision, fingerprints: talk(4).map(messageFingerprint) })
    expect((await post(delta)).status).toBe(200)
    expect(await title(threadId)).toBe('Reworded opener')
  })

  it('answers 400, not 500, for a thread id that is not a uuid, and every 400 is no-store', async () => {
    const bad = await get('not-a-uuid')
    expect(bad.status).toBe(400)
    expect(bad.headers.get('cache-control')).toBe('private, no-store')
    const body = await post({ threadId: 'x' })
    expect(body.status).toBe(400)
    expect(body.headers.get('cache-control')).toBe('private, no-store')
  })

  it('rejects a delta with a stray field, and a body that is neither shape', async () => {
    const { threadId, revision } = await (await post({ threadId: null, messages: talk(2) })).json()
    const delta = buildDelta([...talk(2), msg('user', 'x')], { threadId, revision, fingerprints: talk(2).map(messageFingerprint) })
    expect((await post({ ...delta, userId: OTHER })).status).toBe(400)
    expect((await post({ ...delta, base: { ...delta.base, extra: 1 } })).status).toBe(400)
    expect((await post({ threadId })).status).toBe(400)
  })
})
