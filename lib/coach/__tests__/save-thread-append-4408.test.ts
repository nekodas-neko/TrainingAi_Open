// #4408: a save appends new rows and rewrites only the rows that changed. Real rows; a row's own id is
// how this tells "left alone" from "deleted and written again". Needs DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { buildDelta, messageFingerprint } from '@trainingai/shared/coach/delta'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000440821'
const OTHER = '00000000-0000-4000-8000-000000440822'

type Msg = { role: string; parts: unknown[] }
const msg = (role: string, text: string): Msg => ({ role, parts: [{ type: 'text', text }] })
const talk = (n: number): Msg[] => Array.from({ length: n }, (_, i) => msg(i % 2 ? 'assistant' : 'user', `Made-up line ${i}`))

describe.skipIf(!canRun)('saving a Coach thread (#4408)', () => {
  const lib = async () => ({
    ...(await import('@/lib/coach/threads')),
    db: (await import('@/lib/data/postgres/client')).getDb(),
  })
  const rowIds = async (threadId: string) => {
    const { db } = await lib()
    const rows = await db.execute(sql`SELECT position, id FROM coach_messages WHERE thread_id = ${threadId} ORDER BY position`)
    return rows.rows as { position: number; id: string }[]
  }
  const copy = async (userId: string, threadId: string, messages: Msg[]) => {
    const { db, loadThreadState } = await lib()
    return { threadId, revision: (await loadThreadState(db, userId, threadId))!.revision, fingerprints: messages.map(messageFingerprint) }
  }

  beforeAll(async () => {
    const { db } = await lib()
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    for (const [id, tag] of [[ME, 'a'], [OTHER, 'b']]) {
      await db.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${id}, ${`save-4408-${tag}@example.com`}, 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
    }
  })
  afterAll(async () => {
    const { db } = await lib()
    await db.execute(sql`DELETE FROM users WHERE id IN (${ME}, ${OTHER})`)
  })

  it('a full save of a longer copy leaves the rows it already had, and adds the new ones', async () => {
    const { db, saveThread, loadThread } = await lib()
    const id = await saveThread(db, ME, null, talk(4))
    const before = await rowIds(id)
    await saveThread(db, ME, id, talk(6))
    const after = await rowIds(id)
    expect(after.slice(0, 4)).toEqual(before)
    expect(after).toHaveLength(6)
    expect(await loadThread(db, ME, id)).toEqual(talk(6))
  })

  it('a full save rewrites only the rows that differ, in place, and drops rows a Retry cut off', async () => {
    const { db, saveThread, loadThread } = await lib()
    const id = await saveThread(db, ME, null, talk(6))
    const before = await rowIds(id)
    const edited = talk(6).map((m, i) => (i === 2 ? msg('user', 'Edited line') : m))
    await saveThread(db, ME, id, edited)
    expect(await rowIds(id)).toEqual(before)
    expect(await loadThread(db, ME, id)).toEqual(edited)

    await saveThread(db, ME, id, edited.slice(0, 3))
    expect(await rowIds(id)).toEqual(before.slice(0, 3))
    expect(await loadThread(db, ME, id)).toEqual(edited.slice(0, 3))
  })

  it('a different key order inside a part is not a change: the row is not written', async () => {
    const { db, saveThread } = await lib()
    const a = { role: 'assistant', parts: [{ type: 'tool-x', output: { b: 1, a: 2 } }] }
    const id = await saveThread(db, ME, null, [msg('user', 'q'), a])
    const versions = async () =>
      (await db.execute(sql`SELECT xmin::text AS v FROM coach_messages WHERE thread_id = ${id} ORDER BY position`)).rows
    const before = await versions()
    await saveThread(db, ME, id, [msg('user', 'q'), { role: 'assistant', parts: [{ output: { a: 2, b: 1 }, type: 'tool-x' }] }])
    expect(await versions()).toEqual(before)
  })

  it('the revision moves forward on every save, even two in one millisecond', async () => {
    const { db, saveThreadState } = await lib()
    const first = await saveThreadState(db, ME, null, talk(2))
    const revisions = [first.revision]
    for (let i = 0; i < 5; i++) revisions.push((await saveThreadState(db, ME, first.id, talk(2))).revision)
    expect(new Set(revisions).size).toBe(6)
    expect([...revisions].sort()).toEqual(revisions)
  })

  it('a delta appends the new rows and updates the changed one, leaving the others', async () => {
    const { db, saveThread, saveThreadDelta, loadThread } = await lib()
    const base = talk(6)
    const id = await saveThread(db, ME, null, base)
    const before = await rowIds(id)
    const now = [...base.map((m, i) => (i === 1 ? msg('assistant', 'Answered card') : m)), msg('user', 'next'), msg('assistant', 'reply')]
    const saved = await saveThreadDelta(db, ME, buildDelta(now, await copy(ME, id, base)))
    expect(saved?.id).toBe(id)
    const after = await rowIds(id)
    expect(after.slice(0, 6)).toEqual(before)
    expect(after).toHaveLength(8)
    expect(await loadThread(db, ME, id)).toEqual(now)

    // Its revision is the one the next delta is cut against.
    const next = [...now, msg('user', 'and again')]
    const held = { threadId: id, revision: saved!.revision, fingerprints: now.map(messageFingerprint) }
    expect(await saveThreadDelta(db, ME, buildDelta(next, held))).not.toBeNull()
    expect(await loadThread(db, ME, id)).toEqual(next)
  })

  it('a delta for a Retry cuts the conversation back', async () => {
    const { db, saveThread, saveThreadDelta, loadThread } = await lib()
    const base = talk(6)
    const id = await saveThread(db, ME, null, base)
    expect(await saveThreadDelta(db, ME, buildDelta(base.slice(0, 5), await copy(ME, id, base)))).not.toBeNull()
    expect(await loadThread(db, ME, id)).toEqual(base.slice(0, 5))
  })

  it('a delta against another copy writes nothing: another revision, another count, another account, no thread', async () => {
    const { db, saveThread, saveThreadDelta, loadThread } = await lib()
    const base = talk(4)
    const id = await saveThread(db, ME, null, base)
    const held = await copy(ME, id, base)
    const now = [...base, msg('user', 'more')]

    expect(await saveThreadDelta(db, ME, buildDelta(now, { ...held, revision: '2020-01-01T00:00:00.000Z' }))).toBeNull()
    expect(await saveThreadDelta(db, ME, buildDelta(now, { ...held, fingerprints: held.fingerprints.slice(0, 3) }))).toBeNull()
    expect(await saveThreadDelta(db, OTHER, buildDelta(now, held))).toBeNull()
    expect(await saveThreadDelta(db, ME, buildDelta(now, { ...held, threadId: '00000000-0000-4000-8000-000000440899' }))).toBeNull()
    expect(await loadThread(db, ME, id)).toEqual(base)
    expect(await rowIds(id)).toHaveLength(4)
  })

  it('a save aimed at another account\'s thread id makes a new thread and leaves theirs alone', async () => {
    const { db, saveThread, saveThreadState, loadThreadState } = await lib()
    const theirs = await saveThread(db, OTHER, null, talk(2))
    const rev = (await loadThreadState(db, OTHER, theirs))!.revision
    const mine = await saveThreadState(db, ME, theirs, talk(3))
    expect(mine.id).not.toBe(theirs)
    expect(await loadThreadState(db, OTHER, theirs)).toEqual({ messages: talk(2), revision: rev })
    expect(await loadThreadState(db, ME, theirs)).toBeNull()
  })

  it('a failed delta rolls back whole, and a NUL in a part is stripped', async () => {
    const { db, saveThread, saveThreadDelta, loadThread } = await lib()
    const base = talk(2)
    const id = await saveThread(db, ME, null, base)
    const held = await copy(ME, id, base)
    const bad = buildDelta([...base, { role: null as unknown as string, parts: [] }], held)
    await expect(saveThreadDelta(db, ME, bad)).rejects.toThrow()
    expect(await loadThread(db, ME, id)).toEqual(base)

    await saveThreadDelta(db, ME, buildDelta([...base, msg('user', 'ab\u0000cd')], held))
    expect((await loadThread(db, ME, id))![2]).toEqual(msg('user', 'abcd'))
  })
})
