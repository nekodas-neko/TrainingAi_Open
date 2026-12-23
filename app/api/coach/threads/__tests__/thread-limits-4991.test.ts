// #4991 on the route: an account keeps a capped number of Coach threads (oldest first out, never the
// one being saved) and a new thread has a size limit. Real rows. Needs DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000499101'
const OTHER = '00000000-0000-4000-8000-000000499102'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: ME } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const msg = (text: string) => ({ role: 'user', parts: [{ type: 'text', text }] })

async function post(body: unknown) {
  const { POST } = await import('@/app/api/coach/threads/route')
  return POST(new Request('http://localhost/api/coach/threads', { method: 'POST', body: JSON.stringify(body) }))
}
async function db() {
  return (await import('@/lib/data/postgres/client')).getDb()
}
/** `n` threads for a user, a minute apart, all inside the 30-day window. Titles are their rank, 1 the oldest. */
async function seed(userId: string, n: number) {
  await (await db()).execute(sql`
    INSERT INTO coach_threads (user_id, title, updated_at)
    SELECT ${userId}, g::text, now() - ((${n} - g + 1) * interval '1 minute') FROM generate_series(1, ${n}::int) g`)
}
async function titles(userId: string): Promise<string[]> {
  const res = await (await db()).execute(sql`SELECT title FROM coach_threads WHERE user_id = ${userId}`)
  return res.rows.map(r => r.title as string)
}

describe.skipIf(!canRun)('Coach thread limits (#4991)', () => {
  beforeAll(async () => {
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    for (const [id, tag] of [[ME, 'a'], [OTHER, 'b']]) {
      await (await db()).execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${id}, ${`limits-4991-${tag}@example.com`}, 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
    }
  })
  afterAll(async () => { await (await db()).execute(sql`DELETE FROM users WHERE id IN (${ME}, ${OTHER})`) })
  beforeEach(async () => { await (await db()).execute(sql`DELETE FROM coach_threads WHERE user_id IN (${ME}, ${OTHER})`) })

  it('keeps the newest up to the cap, and leaves another account alone', async () => {
    const { MAX_THREADS_PER_ACCOUNT: cap } = await import('@/lib/coach/threads')
    await seed(ME, cap)
    await seed(OTHER, 3)
    expect((await post({ threadId: null, messages: [msg('newest')] })).status).toBe(200)
    const mine = await titles(ME)
    expect(mine).toHaveLength(cap)
    expect(mine).toContain('newest')
    expect(mine).not.toContain('1')
    expect(mine).toContain('2')
    expect(await titles(OTHER)).toHaveLength(3)
  })

  it('never removes the thread being saved, even when it was the oldest', async () => {
    const { MAX_THREADS_PER_ACCOUNT: cap } = await import('@/lib/coach/threads')
    await seed(ME, cap + 1)
    const [{ id }] = (await (await db()).execute(sql`SELECT id FROM coach_threads WHERE user_id = ${ME} AND title = '1'`)).rows
    expect((await post({ threadId: id, messages: [msg('saved again')] })).status).toBe(200)
    const mine = await titles(ME)
    expect(mine).toHaveLength(cap)
    expect(mine).toContain('saved again')
    expect(mine).not.toContain('2')
  })

  it('keeps a thread another device is saving while the cap is applied', async () => {
    const { MAX_THREADS_PER_ACCOUNT: cap } = await import('@/lib/coach/threads')
    const { getPool } = await import('@/lib/data/postgres/client')
    await seed(ME, cap)
    const other = await getPool().connect()
    try {
      await other.query('BEGIN')
      await other.query(`UPDATE coach_threads SET updated_at = now() WHERE user_id = $1 AND title = '1'`, [ME])
      const saving = post({ threadId: null, messages: [msg('newest')] })
      // Commit only once the cap's delete is waiting on the row the other connection holds.
      await vi.waitFor(async () => {
        const { rows } = await getPool().query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE 'delete from "coach_threads"%'`)
        expect(rows).toHaveLength(1)
      }, { timeout: 10_000 })
      await other.query('COMMIT')
      expect((await saving).status).toBe(200)
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
    }
    expect(await titles(ME)).toContain('1')
  })

  it('refuses a new thread over the size limit and stores nothing, but still saves one that has grown', async () => {
    const { MAX_NEW_THREAD_BYTES } = await import('@/lib/coach/threads')
    const big = [msg('x'.repeat(MAX_NEW_THREAD_BYTES))]
    const refused = await post({ threadId: null, messages: big })
    expect(refused.status).toBe(413)
    expect(refused.headers.get('cache-control')).toBe('private, no-store')
    expect(await titles(ME)).toHaveLength(0)

    // #5034: nor into a thread that held little. One already past the cap has grown by deltas.
    const small = await (await post({ threadId: null, messages: [msg('small')] })).json()
    expect((await post({ threadId: small.threadId, messages: big })).status).toBe(413)
    const grown = await post({
      threadId: small.threadId, base: { count: 1, revision: small.revision }, length: 2, changed: [], append: big,
    })
    expect(grown.status).toBe(200)
    expect((await post({ threadId: small.threadId, messages: big })).status).toBe(200)
  })

  it('refuses a delta that would take a thread over its ceiling, keeps the saved copy, and takes a new chat', async () => {
    const { MAX_THREAD_BYTES } = await import('@/lib/coach/threads')
    const { THREAD_FULL } = await import('@trainingai/shared/coach/delta')
    // Each delta is under the request limit; together they pass the ceiling on the third.
    const big = msg('z'.repeat(Math.floor(MAX_THREAD_BYTES * 0.45)))
    let saved = await (await post({ threadId: null, messages: [msg('start')] })).json()
    const append = (count: number) => post({
      threadId: saved.threadId, base: { count, revision: saved.revision },
      length: count + 1, changed: [], append: [big],
    })
    for (const count of [1, 2]) {
      const res = await append(count)
      expect(res.status).toBe(200)
      saved = await res.json()
    }
    const refused = await append(3)
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: THREAD_FULL })
    const { loadThreadState } = await import('@/lib/coach/threads')
    const kept = await loadThreadState(await db(), ME, saved.threadId)
    expect(kept?.messages).toHaveLength(3)
    expect(kept?.revision).toBe(saved.revision)
    expect((await post({ threadId: null, messages: [msg('a new chat')] })).status).toBe(200)
  })

  it('takes a full 60-message turn at the largest message size on record', async () => {
    const turn = Array.from({ length: 60 }, () => msg('y'.repeat(52_571)))
    expect((await post({ threadId: null, messages: turn })).status).toBe(200)
  })
})
