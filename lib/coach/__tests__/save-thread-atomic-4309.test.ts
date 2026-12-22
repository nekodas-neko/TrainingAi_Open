import { describe, it, expect } from 'vitest'

// #4309: a failed save leaves the old conversation in place, and a NUL character in a text part no longer
// fails the save. Real rows, one transaction rolled back at the end (#4295). Needs DATABASE_URL.
const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000000043b1'
const ROLLBACK = new Error('rollback')

describe.skipIf(!canRun)('saveThread (#4309)', () => {
  it('keeps the old messages when the insert fails, and strips a NUL from text', async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    const { saveThread, loadThread } = await import('@/lib/coach/threads')
    await getDb().transaction(async tx => {
      const db = tx as unknown as Parameters<typeof saveThread>[0]
      await tx.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${USER}, 'thread-4309@example.com', 'x', 'Australia/Brisbane')`)
      const id = await saveThread(db, USER, null, [
        { role: 'user', parts: [{ type: 'text', text: 'How is my block going?' }] },
        { role: 'assistant', parts: [{ type: 'text', text: 'Week three of a steady build.' }] },
      ])

      // A null role fails the insert, after the delete would have run.
      await expect(saveThread(db, USER, id, [
        { role: null as unknown as string, parts: [{ type: 'text', text: 'broken' }] },
      ])).rejects.toThrow()
      expect(await loadThread(db, USER, id)).toHaveLength(2)

      await saveThread(db, USER, id, [{ role: 'user', parts: [{ type: 'text', text: 'ab\u0000cd' }] }])
      expect(await loadThread(db, USER, id)).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'abcd' }] }])
      throw ROLLBACK
    }).catch(err => { if (err !== ROLLBACK) throw err })
  })
})
