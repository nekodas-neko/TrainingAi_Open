import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import type { getDb } from '@/lib/data/postgres/client'
import * as s from '@/lib/data/postgres/schema'

type Db = ReturnType<typeof getDb>

/** How long a conversation is kept. Applied changes (`coach_changes`) are kept indefinitely —
 *  they are a record of what happened to the program, not chat scrollback. */
export const THREAD_RETENTION_DAYS = 30

export interface StoredMessage {
  role: string
  parts: unknown[]
}

export interface ThreadSummary {
  id: string
  title: string
  updatedAt: Date
  messageCount: number
}

/**
 * Replace a thread's messages with the current client state.
 *
 * Whole-thread replace rather than append: `useChat` owns the message array, a turn can rewrite
 * earlier parts as tool results arrive, and reconciling that incrementally would be a second
 * source of truth for something the client already knows. Threads are short, so the write is small.
 */
export async function saveThread(
  db: Db,
  userId: string,
  threadId: string | null,
  messages: StoredMessage[],
): Promise<string> {
  const title = stripNulChars(firstUserText(messages).slice(0, 120)) as string

  // #4309: one transaction. A failed insert used to leave the delete committed, and the whole
  // conversation gone; now it rolls back and the old messages stay.
  const clean = messages.map(m => ({ ...m, parts: stripNulChars(m.parts) as unknown[] }))
  const id = await db.transaction(async tx => {
    let id = threadId
    if (id) {
      // Row lock first (and the ownership check with it): two overlapping saves of one thread queue
      // here instead of interleaving into the (thread_id, position) unique index. A client-supplied
      // id must not reach another user's thread.
      const [locked] = await tx
        .select({ id: s.coachThreads.id })
        .from(s.coachThreads)
        .where(and(eq(s.coachThreads.id, id), eq(s.coachThreads.userId, userId)))
        .for('update')
      if (!locked) id = null   // not ours (or gone) — fall through and create a new one
      else {
        await tx.update(s.coachThreads)
          .set({ updatedAt: new Date(), ...(title ? { title } : {}) })
          .where(and(eq(s.coachThreads.id, id), eq(s.coachThreads.userId, userId)))
      }
    }

    if (!id) {
      const [created] = await tx
        .insert(s.coachThreads)
        .values({ userId, title })
        .returning({ id: s.coachThreads.id })
      id = created.id
    }

    await tx.delete(s.coachMessages).where(eq(s.coachMessages.threadId, id))
    if (clean.length > 0) {
      await tx.insert(s.coachMessages).values(
        clean.map((m, position) => ({
          threadId: id!,
          userId,
          role: m.role,
          parts: m.parts,
          position,
        })),
      )
    }
    return id
  })

  await pruneOldThreads(db, userId)
  return id
}

/** Runs on every save. Without a cron layer this is the only moment retention can be enforced. */
async function pruneOldThreads(db: Db, userId: string): Promise<void> {
  const cutoff = new Date(Date.now() - THREAD_RETENTION_DAYS * 86_400_000)
  await db.delete(s.coachThreads)
    .where(and(eq(s.coachThreads.userId, userId), lt(s.coachThreads.updatedAt, cutoff)))
}

export async function listThreads(db: Db, userId: string, limit = 20): Promise<ThreadSummary[]> {
  const rows = await db
    .select({ id: s.coachThreads.id, title: s.coachThreads.title, updatedAt: s.coachThreads.updatedAt })
    .from(s.coachThreads)
    .where(eq(s.coachThreads.userId, userId))
    .orderBy(desc(s.coachThreads.updatedAt))
    .limit(limit)
  if (rows.length === 0) return []

  // A grouped second query rather than a correlated subquery in the SELECT list. The subquery
  // version returned 0 for every thread while the same SQL by hand returned the right counts —
  // Drizzle's interpolation of the table/column references inside `sql` was not producing the
  // correlation. Two small queries are worth more than a clever one that silently reports zero.
  const counts = await db
    .select({ threadId: s.coachMessages.threadId, n: sql<number>`count(*)::int` })
    .from(s.coachMessages)
    .where(inArray(s.coachMessages.threadId, rows.map(r => r.id)))
    .groupBy(s.coachMessages.threadId)
  const byThread = new Map(counts.map(c => [c.threadId, Number(c.n)]))

  return rows.map(r => ({ ...r, messageCount: byThread.get(r.id) ?? 0 }))
}

export async function loadThread(db: Db, userId: string, threadId: string): Promise<StoredMessage[] | null> {
  return (await loadThreadState(db, userId, threadId))?.messages ?? null
}

/** A saved thread and the revision it is at. The revision changes on every save (`updatedAt`, which a
 *  save moves forward by at least a millisecond), so a phone can say which copy it built a delta on. */
export interface ThreadState {
  messages: StoredMessage[]
  revision: string
}

export const threadRevision = (updatedAt: Date) => updatedAt.toISOString()

/**
 * The thread's messages and revision, only if the thread is this user's (#4408). `null` for a thread
 * that is someone else's, gone, or never existed: the three read alike, so an id says nothing about
 * whose it is. The revision is read before and after the rows and must agree: a save lands its rows
 * and its new `updatedAt` together, so a pair that agrees is one consistent copy.
 */
export async function loadThreadState(db: Db, userId: string, threadId: string): Promise<ThreadState | null> {
  const owned = () => db
    .select({ updatedAt: s.coachThreads.updatedAt })
    .from(s.coachThreads)
    .where(and(eq(s.coachThreads.id, threadId), eq(s.coachThreads.userId, userId)))
    .limit(1)

  for (let attempt = 0; attempt < 3; attempt++) {
    const [before] = await owned()
    if (!before) return null

    const rows = await db
      .select({ role: s.coachMessages.role, parts: s.coachMessages.parts })
      .from(s.coachMessages)
      .where(and(eq(s.coachMessages.threadId, threadId), eq(s.coachMessages.userId, userId)))
      .orderBy(asc(s.coachMessages.position))

    const [after] = await owned()
    if (after && after.updatedAt.getTime() === before.updatedAt.getTime()) {
      return {
        messages: rows.map(r => ({ role: r.role, parts: (r.parts as unknown[]) ?? [] })),
        revision: threadRevision(before.updatedAt),
      }
    }
    // A save landed between the reads: read again.
  }
  return null
}

/** Applied changes, newest first. The half of history that costs nothing — the rows already exist
 *  because Apply wrote them. */
export async function listAppliedChanges(db: Db, userId: string, limit = 20) {
  return db
    .select({
      id: s.coachChanges.id,
      summary: s.coachChanges.summary,
      appliedAt: s.coachChanges.appliedAt,
      undoneAt: s.coachChanges.undoneAt,
    })
    .from(s.coachChanges)
    .where(eq(s.coachChanges.userId, userId))
    .orderBy(desc(s.coachChanges.appliedAt))
    .limit(limit)
}

function firstUserText(messages: StoredMessage[]): string {
  for (const m of messages) {
    if (m.role !== 'user') continue
    for (const part of m.parts as { type?: string; text?: string }[]) {
      if (part?.type === 'text' && part.text) return part.text
    }
  }
  return ''
}

/** Postgres `jsonb` and `text` refuse U+0000 (`\u0000`), so one in a message part failed the whole save. Removed from every string, at any depth. */
export function stripNulChars(value: unknown): unknown {
  if (typeof value === 'string') return value.includes('\u0000') ? value.replaceAll('\u0000', '') : value
  if (Array.isArray(value)) return value.map(stripNulChars)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.replaceAll('\u0000', ''), stripNulChars(v)]))
  }
  return value
}
