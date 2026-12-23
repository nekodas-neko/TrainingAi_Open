// #5034 — the size cap for a new thread also holds for a full save into a small one, and one
// account's Coach history has a byte total, oldest first. Real Postgres, skipped without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import {
  MAX_ACCOUNT_THREAD_BYTES, MAX_NEW_THREAD_BYTES, NewThreadTooLargeError,
  loadThreadState, saveThreadDelta, saveThreadState,
} from '../threads'
import type { getDb } from '@/lib/data/postgres/client'

const canRun = !!process.env.DATABASE_URL
const USER = '50340000-0000-4000-8000-0000000000b1'
const OTHER = '50340000-0000-4000-8000-0000000000b2'
const MB = 1024 * 1024
const text = (bytes: number) => [{ role: 'user', parts: [{ type: 'text', text: 'a'.repeat(bytes) }] }]

describe.skipIf(!canRun)('Coach history size limits (#5034)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof getDb>
  const clean = () => pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[USER, OTHER]])
  const ids = async (user = USER) => (await pool.query(
    'SELECT id FROM coach_threads WHERE user_id = $1', [user])).rows.map(r => r.id)

  /** A thread of about `bytes`, last saved `minutesAgo`, written directly so no save prunes it. */
  async function seed(bytes: number, minutesAgo: number, user = USER): Promise<string> {
    const id = (await pool.query(
      `INSERT INTO coach_threads (user_id, title, updated_at)
       VALUES ($1, 't', now() - make_interval(mins => $2)) RETURNING id`, [user, minutesAgo])).rows[0].id
    await pool.query(
      `INSERT INTO coach_messages (thread_id, user_id, role, parts, position)
       VALUES ($1, $2, 'user', jsonb_build_array(jsonb_build_object('type', 'text', 'text', repeat('a', $3))), 0)`,
      [id, user, bytes])
    return id
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    db = client.getDb()
    await client.ensureSchema()
  }, 60_000)
  beforeEach(async () => {
    await clean()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES
         ($1, 'threads-5034@example.com', 'x', 'Australia/Brisbane'),
         ($2, 'threads-5034-other@example.com', 'x', 'Australia/Brisbane')`, [USER, OTHER])
  })
  afterAll(async () => { if (canRun) await clean() })

  it('refuses a full save over the new-thread cap into a thread that held little, and keeps the saved copy', async () => {
    const { id } = await saveThreadState(db, USER, null, text(10))
    await expect(saveThreadState(db, USER, id, text(MAX_NEW_THREAD_BYTES + 1)))
      .rejects.toBeInstanceOf(NewThreadTooLargeError)
    expect((await loadThreadState(db, USER, id))?.messages).toEqual(text(10))
  })

  it('still takes a full save of a thread that had already grown past that cap', async () => {
    const id = await seed(MAX_NEW_THREAD_BYTES + MB, 1)
    const saved = await saveThreadState(db, USER, id, text(MAX_NEW_THREAD_BYTES + 2 * MB))
    expect(saved.id).toBe(id)
  })

  it('removes the oldest threads past the account total, and nobody else\'s', async () => {
    const each = 12 * MB
    const fit = Math.floor(MAX_ACCOUNT_THREAD_BYTES / each)
    const seeded: string[] = []
    for (let i = 0; i < fit + 2; i++) seeded.push(await seed(each, fit + 10 - i)) // oldest first
    const theirs = await seed(each, 500, OTHER)

    const { id } = await saveThreadState(db, USER, null, text(10))

    const left = await ids()
    expect(left).toContain(id)
    expect(left).toHaveLength(fit + 1)
    expect(left).not.toContain(seeded[0])
    expect(left).not.toContain(seeded[1])
    expect(left).toContain(seeded[2])
    expect(await ids(OTHER)).toEqual([theirs])
  }, 60_000)

  it('never removes the thread being saved, though it is the oldest, on a delta save', async () => {
    const each = 12 * MB
    const oldest = await seed(each, 1000)
    for (let i = 0; i < Math.floor(MAX_ACCOUNT_THREAD_BYTES / each); i++) await seed(each, 100 - i)
    const revision = (await loadThreadState(db, USER, oldest))!.revision
    const count = (await ids()).length

    const saved = await saveThreadDelta(db, USER, {
      threadId: oldest, base: { revision, count: 1 }, length: 2, changed: [], append: text(10),
    })

    expect(saved?.id).toBe(oldest)
    const left = await ids()
    expect(left).toContain(oldest)
    expect(left.length).toBeLessThan(count)
  }, 60_000)
})
