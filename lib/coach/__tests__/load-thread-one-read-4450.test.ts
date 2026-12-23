// #4450 item 5: the saved thread's revision and its rows are read in one statement. A save lands its
// rows and its new revision in one transaction, so a save landing during the read must never give a
// copy whose revision belongs to one save and whose rows to another. Real rows; needs DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000445011'
const OTHER = '00000000-0000-4000-8000-000000445012'
const talk = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: `Made-up line ${i}` }] }))

describe.skipIf(!canRun)('loadThreadState reads one consistent copy (#4450)', () => {
  const lib = async () => ({
    ...(await import('@/lib/coach/threads')),
    db: (await import('@/lib/data/postgres/client')).getDb(),
  })
  beforeAll(async () => {
    const { db } = await lib()
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    for (const [id, tag] of [[ME, 'a'], [OTHER, 'b']]) {
      await db.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${id}, ${`load-4450-${tag}@example.com`}, 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
    }
  })
  afterAll(async () => {
    const { db } = await lib()
    await db.execute(sql`DELETE FROM users WHERE id IN (${ME}, ${OTHER})`)
  })

  it('takes one statement for the thread, however many messages it has', async () => {
    const { db, saveThread, loadThreadState } = await lib()
    const id = await saveThread(db, ME, null, talk(6))
    let statements = 0
    const spy = new Proxy(db, { get: (t, k, r) => { if (k === 'select' || k === 'execute') statements++; return Reflect.get(t, k, r) } })
    const state = await loadThreadState(spy as typeof db, ME, id)
    expect(statements).toBe(1)
    expect(state!.messages).toHaveLength(6)
    expect(state!.messages[3]).toEqual(talk(6)[3])
  })

  it('reads a thread with no messages, and answers null alike for someone else\'s thread and one that is not there', async () => {
    const { db, saveThread, loadThreadState } = await lib()
    const id = await saveThread(db, ME, null, talk(2))
    await db.execute(sql`DELETE FROM coach_messages WHERE thread_id = ${id}`)
    expect((await loadThreadState(db, ME, id))!.messages).toEqual([])
    expect(await loadThreadState(db, OTHER, id)).toBeNull()
    expect(await loadThreadState(db, ME, '00000000-0000-4000-8000-000000445099')).toBeNull()
  })

  it('never returns a revision from one save with the rows of another while saves land during the reads', async () => {
    const { db, saveThreadState, loadThreadState } = await lib()
    // Each save n holds n+1 messages, so the rows say which save they came from.
    const first = await saveThreadState(db, ME, null, talk(1))
    const countAt = new Map<string, number>([[first.revision, 1]])
    let stop = false
    const saver = (async () => {
      for (let n = 2; n <= 200 && !stop; n++) {
        const saved = await saveThreadState(db, ME, first.id, talk(n))
        countAt.set(saved.revision, n)
      }
    })()
    // #5059: on a busy machine every read could fall between two saves. So before each run of 20 reads the
    // reader waits for one more save to land, and the reads still race the saves that follow it.
    const oneMoreSave = async () => {
      const had = countAt.size
      const until = Date.now() + 5_000
      while (countAt.size === had) {
        if (Date.now() > until) throw new Error('no save landed within 5 seconds')
        await new Promise(r => setTimeout(r, 1))
      }
    }
    const seen: { revision: string; count: number }[] = []
    while (seen.length < 120) {
      if (seen.length % 20 === 0) await oneMoreSave()
      const got = await loadThreadState(db, ME, first.id)
      seen.push({ revision: got!.revision, count: got!.messages.length })
    }
    stop = true
    await saver
    for (const s of seen) expect(countAt.get(s.revision)).toBe(s.count)
    expect(new Set(seen.map(s => s.count)).size).toBeGreaterThan(1) // saves really did land between reads
  })
})
