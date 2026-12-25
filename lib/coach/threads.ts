import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm'
import type { CoachDelta } from '@trainingai/shared/coach/delta'
import type { getDb } from '@/lib/data/postgres/client'
import * as s from '@/lib/data/postgres/schema'
import { coachUndoGone } from './apply'
import { TRAINED_SINCE_UNDO, undoRefusalText } from './undo-answer'
import { lockAccountRow } from './lock-wait'

type Db = ReturnType<typeof getDb>

/** How long a conversation is kept. Applied changes (`coach_changes`) are kept indefinitely —
 *  they are a record of what happened to the program, not chat scrollback. */
export const THREAD_RETENTION_DAYS = 30

/**
 * How many conversations one account keeps (#4991); the oldest go first. A limit on abuse, not on
 * use: inside the 30-day window it is about 16 new conversations a day, every day, against the 20
 * messages in all that production held when `app/api/coach/route.ts` was sized.
 */
export const MAX_THREADS_PER_ACCOUNT = 500

/**
 * The most a new conversation may weigh, as JSON (#4991). The largest real message recorded is
 * 52,571 bytes and the mean 9,463 (`app/api/coach/route.ts`): 60 messages, a full turn, all at the
 * largest is 3.2 MB, and this is about 80 of the largest. It is checked when a thread is created,
 * and on a full save into one that held no more than this (#5034); a thread already past it has
 * grown by deltas and answers to `MAX_THREAD_BYTES` instead.
 */
export const MAX_NEW_THREAD_BYTES = 4 * 1024 * 1024

/**
 * The most one conversation may weigh once saved (#4991). A delta save adds to what is stored, so
 * without this a thread grows by up to 8 MB a save: about 1 GB over its 120 messages. A thread holds
 * at most 120 messages, and 120 at the largest real size on record (52,571 bytes) is 6.3 MB; this is
 * two and a half times that, and twice the most a full save can carry. A full save replaces the
 * thread and is held by its request limit, so only a delta is checked.
 */
export const MAX_THREAD_BYTES = 16 * 1024 * 1024

/**
 * The most all of one account's conversations may weigh together (#5034); the oldest go first. At
 * the mean real message (9,463 bytes) it is about 14,000 messages, against the 20 production held;
 * even at 120 messages all of the largest size it keeps twenty such threads.
 */
export const MAX_ACCOUNT_THREAD_BYTES = 128 * 1024 * 1024

export class ThreadFullError extends Error {
  constructor() { super('a coach thread is at its size ceiling') }
}

export class NewThreadTooLargeError extends Error {
  constructor() { super('a new coach thread is over the size limit') }
}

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
 * Save a thread's messages from the client's full copy (the web app, and an app that has no revision
 * to cut a delta against). Returns the thread id.
 */
export async function saveThread(
  db: Db,
  userId: string,
  threadId: string | null,
  messages: StoredMessage[],
): Promise<string> {
  return (await saveThreadState(db, userId, threadId, messages)).id
}

export interface SavedThread {
  id: string
  revision: string
}

/** The next `updatedAt`: now, but always later than the last one, so a revision never repeats. */
const nextUpdatedAt = (previous: Date | null) =>
  new Date(Math.max(Date.now(), previous ? previous.getTime() + 1 : 0))

const sameMessage = (a: StoredMessage, b: StoredMessage) =>
  a.role === b.role && stableStringify(a.parts) === stableStringify(b.parts)

/**
 * The same value with every object's keys in sorted order, at any depth. Postgres `jsonb` does not keep
 * the order a client wrote (it keeps length, then bytes), so a message read back is not byte-for-byte
 * the one saved. The model input is put in this one order (`/api/coach`), so a message reads the same
 * the turn it arrives and every turn after, and the provider's prefix cache is not broken by a reorder.
 */
export function sortKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(sortKeys) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    ) as T
  }
  return value
}

/** Rows compare by their sorted-key JSON, so the order jsonb stores keys in never reads as a change. */
const stableStringify = (value: unknown): string => JSON.stringify(sortKeys(value))

/**
 * Make a thread's stored messages the client's full copy (#4408): rows already equal are left alone,
 * rows that differ are updated in place, rows past the stored end are appended, and rows past the
 * client's end (a Retry cut the conversation short) are removed. The thread is never emptied and
 * re-filled.
 *
 * `useChat` owns the message array and a turn can rewrite earlier parts as tool results arrive, so
 * the client's copy is the truth for what the thread says; this only avoids rewriting what has not
 * moved.
 */
export async function saveThreadState(
  db: Db,
  userId: string,
  threadId: string | null,
  messages: StoredMessage[],
): Promise<SavedThread> {
  const title = stripNulChars(firstUserText(messages).slice(0, 120)) as string

  // #4309: one transaction. A failed write rolls back and the old messages stay.
  const clean = messages.map(m => ({ ...m, parts: stripNulChars(m.parts) as unknown[] }))
  const saved = await db.transaction(async tx => {
    let id = threadId
    let existing: StoredMessage[] = []
    let updatedAt: Date | null = null
    if (id) {
      await lockAccountRow(tx as never, userId) // #5124: the message rows name the person
      // Row lock first (and the ownership check with it): two overlapping saves of one thread queue
      // here instead of interleaving into the (thread_id, position) unique index. A client-supplied
      // id must not reach another user's thread.
      const [locked] = await tx
        .select({ id: s.coachThreads.id, updatedAt: s.coachThreads.updatedAt })
        .from(s.coachThreads)
        .where(and(eq(s.coachThreads.id, id), eq(s.coachThreads.userId, userId)))
        .for('update')
      if (!locked) id = null   // not ours (or gone) — fall through and create a new one
      else {
        updatedAt = nextUpdatedAt(locked.updatedAt)
        const [touched] = await tx.update(s.coachThreads)
          .set({ updatedAt, ...(title ? { title } : {}) })
          .where(and(eq(s.coachThreads.id, id), eq(s.coachThreads.userId, userId)))
          .returning({ id: s.coachThreads.id })
        if (!touched) throw new Error('coach thread vanished during save')
        existing = (await tx
          .select({ role: s.coachMessages.role, parts: s.coachMessages.parts })
          .from(s.coachMessages)
          .where(and(eq(s.coachMessages.threadId, id), eq(s.coachMessages.userId, userId)))
          .orderBy(asc(s.coachMessages.position)))
          .map(r => ({ role: r.role, parts: (r.parts as unknown[]) ?? [] }))
      }
    }

    // By what the row held before (#5034), so a small thread cannot take in one full save what a
    // new one is refused. A new thread held nothing.
    if (jsonBytes(clean) > MAX_NEW_THREAD_BYTES && jsonBytes(existing) <= MAX_NEW_THREAD_BYTES) {
      throw new NewThreadTooLargeError()
    }

    if (!id) {
      const [created] = await tx
        .insert(s.coachThreads)
        .values({ userId, title })
        .returning({ id: s.coachThreads.id, updatedAt: s.coachThreads.updatedAt })
      id = created.id
      updatedAt = created.updatedAt
    }

    for (const [position, message] of clean.entries()) {
      if (position < existing.length) {
        if (sameMessage(existing[position], message)) continue
        await updateRow(tx, id, userId, position, message)
      }
    }
    await removeRowsFrom(tx, id, userId, clean.length)
    await insertRows(tx, id, userId, existing.length, clean.slice(existing.length))
    return { id, revision: threadRevision(updatedAt!) }
  })

  await pruneOldThreads(db, userId, saved.id)
  return saved
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Rewrite one stored message in place, and fail the save if that did not hit exactly one row. */
async function updateRow(tx: Tx, threadId: string, userId: string, position: number, message: StoredMessage) {
  const hit = await tx.update(s.coachMessages)
    .set({ role: message.role, parts: message.parts })
    .where(and(
      eq(s.coachMessages.threadId, threadId),
      eq(s.coachMessages.userId, userId),
      eq(s.coachMessages.position, position),
    ))
    .returning({ id: s.coachMessages.id })
  if (hit.length !== 1) throw new Error(`coach message ${position} is not in the thread`)
}

async function removeRowsFrom(tx: Tx, threadId: string, userId: string, position: number) {
  await tx.delete(s.coachMessages).where(and(
    eq(s.coachMessages.threadId, threadId),
    eq(s.coachMessages.userId, userId),
    gte(s.coachMessages.position, position),
  ))
}

async function insertRows(tx: Tx, threadId: string, userId: string, from: number, rows: StoredMessage[]) {
  if (rows.length === 0) return
  const inserted = await tx.insert(s.coachMessages).values(
    rows.map((m, i) => ({ threadId, userId, role: m.role, parts: m.parts, position: from + i })),
  ).returning({ id: s.coachMessages.id })
  if (inserted.length !== rows.length) throw new Error('coach messages were not all saved')
}

/**
 * Save a delta (#4408): the changed rows are updated in place and the new ones appended, against the
 * copy the phone says it holds. Returns `null` when the stored thread is not that copy (not this
 * user's, gone, a different revision or message count): nothing is written, and the phone sends the
 * full history.
 */
export async function saveThreadDelta(db: Db, userId: string, delta: CoachDelta): Promise<SavedThread | null> {
  const saved = await db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    const [locked] = await tx
      .select({ id: s.coachThreads.id, title: s.coachThreads.title, updatedAt: s.coachThreads.updatedAt })
      .from(s.coachThreads)
      .where(and(eq(s.coachThreads.id, delta.threadId), eq(s.coachThreads.userId, userId)))
      .for('update')
    if (!locked || threadRevision(locked.updatedAt) !== delta.base.revision) return null

    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.coachMessages)
      .where(and(eq(s.coachMessages.threadId, delta.threadId), eq(s.coachMessages.userId, userId)))
    if (Number(n) !== delta.base.count) return null

    const changed = delta.changed.map(c => ({ index: c.index, message: cleanMessage(c.message) }))
    const append = delta.append.map(cleanMessage)
    for (const { index, message } of changed) await updateRow(tx, delta.threadId, userId, index, message)
    await removeRowsFrom(tx, delta.threadId, userId, delta.length)
    await insertRows(tx, delta.threadId, userId, delta.base.count, append)
    // Weighed as stored; over the ceiling the transaction rolls back and the saved copy stands.
    const [{ bytes }] = await tx
      .select({ bytes: sql<string>`coalesce(sum(octet_length(${s.coachMessages.parts}::text)), 0)` })
      .from(s.coachMessages)
      .where(and(eq(s.coachMessages.threadId, delta.threadId), eq(s.coachMessages.userId, userId)))
    if (Number(bytes) > MAX_THREAD_BYTES) throw new ThreadFullError()

    const updatedAt = nextUpdatedAt(locked.updatedAt)
    // The title is the first user message's text, as a full save sets it: when that message is among
    // the changed ones (or the thread has none yet) it is read again from the rows as they now stand.
    let title = ''
    if (!locked.title || changed.length > 0) {
      const users = await tx
        .select({ role: s.coachMessages.role, parts: s.coachMessages.parts })
        .from(s.coachMessages)
        .where(and(eq(s.coachMessages.threadId, delta.threadId), eq(s.coachMessages.userId, userId), eq(s.coachMessages.role, 'user')))
        .orderBy(asc(s.coachMessages.position))
      title = stripNulChars(firstUserText(users.map(r => ({ role: r.role, parts: (r.parts as unknown[]) ?? [] }))).slice(0, 120)) as string
    }
    const [touched] = await tx.update(s.coachThreads)
      .set({ updatedAt, ...(title ? { title } : {}) })
      .where(and(eq(s.coachThreads.id, delta.threadId), eq(s.coachThreads.userId, userId)))
      .returning({ id: s.coachThreads.id })
    if (!touched) throw new Error('coach thread vanished during save')
    return { id: delta.threadId, revision: threadRevision(updatedAt) }
  })

  if (saved) await pruneOldThreads(db, userId, saved.id)
  return saved
}

const jsonBytes = (messages: StoredMessage[]) => Buffer.byteLength(JSON.stringify(messages))

const cleanMessage = (m: StoredMessage): StoredMessage => ({ role: m.role, parts: stripNulChars(m.parts) as unknown[] })

/**
 * Runs on every save. Without a cron layer this is the only moment retention can be enforced: by age,
 * then by count, then by the account's byte total, never the thread just saved.
 */
async function pruneOldThreads(db: Db, userId: string, savedId: string): Promise<void> {
  const cutoff = new Date(Date.now() - THREAD_RETENTION_DAYS * 86_400_000)
  await db.delete(s.coachThreads)
    .where(and(eq(s.coachThreads.userId, userId), lt(s.coachThreads.updatedAt, cutoff)))

  // By `updated_at` against a cut-off, not by a list of ids read beforehand (#4991): a delete that has
  // to wait on a row another device is saving checks the row's new `updated_at` and leaves it. With
  // fewer than a full account of other threads the cut-off is null and nothing matches.
  const others = and(eq(s.coachThreads.userId, userId), ne(s.coachThreads.id, savedId))
  const oldestKept = db.select({ updatedAt: s.coachThreads.updatedAt }).from(s.coachThreads)
    .where(others)
    .orderBy(desc(s.coachThreads.updatedAt))
    .offset(MAX_THREADS_PER_ACCOUNT - 2)
    .limit(1)
  await db.delete(s.coachThreads).where(and(others, sql`${s.coachThreads.updatedAt} < (${oldestKept})`))

  // The byte total, by the same kind of cut-off: the newest thread that no longer fits beside the
  // saved one and the threads newer than it. It and everything older go.
  const bytesOf = (threadId: unknown) => sql`coalesce((
    select sum(octet_length(m.parts::text)) from ${s.coachMessages} m
    where m.thread_id = ${threadId} and m.user_id = ${userId}), 0)`
  const newestOver = sql`
    select x.updated_at from (
      select t.updated_at, sum(${bytesOf(sql`t.id`)}) over (order by t.updated_at desc, t.id) as running
      from ${s.coachThreads} t where t.user_id = ${userId} and t.id <> ${savedId}
    ) x
    where x.running + ${bytesOf(savedId)} > ${MAX_ACCOUNT_THREAD_BYTES}
    order by x.updated_at desc limit 1`
  await db.delete(s.coachThreads).where(and(others, sql`${s.coachThreads.updatedAt} <= (${newestOver})`))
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
 * whose it is. The revision and the rows are read in one statement (#4450): a save lands its rows
 * and its new `updatedAt` together, so what one statement sees is one consistent copy.
 */
export async function loadThreadState(db: Db, userId: string, threadId: string): Promise<ThreadState | null> {
  // #4450: one statement. The thread's `updatedAt` and its messages come out of one snapshot, and a
  // save lands its rows and its new `updatedAt` in one transaction, so the pair is always one
  // consistent copy: nothing to compare before and after, and no three-attempt loop. The owner filter
  // is on the thread, so a thread that is someone else's, gone or never there returns no row at all.
  const rows = await db
    .select({ updatedAt: s.coachThreads.updatedAt, role: s.coachMessages.role, parts: s.coachMessages.parts })
    .from(s.coachThreads)
    .leftJoin(s.coachMessages, and(eq(s.coachMessages.threadId, s.coachThreads.id), eq(s.coachMessages.userId, userId)))
    .where(and(eq(s.coachThreads.id, threadId), eq(s.coachThreads.userId, userId)))
    .orderBy(asc(s.coachMessages.position))
  if (rows.length === 0) return null
  return {
    // A thread with no messages comes back as one row with the message columns null.
    messages: rows.filter(r => r.role != null).map(r => ({ role: r.role!, parts: (r.parts as unknown[]) ?? [] })),
    revision: threadRevision(rows[0].updatedAt),
  }
}

/**
 * Applied changes, newest first. The half of history that costs nothing — the rows already exist
 * because Apply wrote them.
 *
 * #5156: a change not yet undone whose target was deleted carries `undoGone`, the sentence its Undo would
 * answer with. It is worked out on each read and stored nowhere.
 */
export async function listAppliedChanges(db: Db, userId: string, limit = 20) {
  const rows = await db
    .select({
      id: s.coachChanges.id,
      summary: s.coachChanges.summary,
      appliedAt: s.coachChanges.appliedAt,
      undoneAt: s.coachChanges.undoneAt,
      domain: s.coachChanges.domain,
      targetId: s.coachChanges.targetId,
      beforeState: s.coachChanges.beforeState,
    })
    .from(s.coachChanges)
    .where(eq(s.coachChanges.userId, userId))
    .orderBy(desc(s.coachChanges.appliedAt))
    .limit(limit)

  const gone = await coachUndoGone(db, userId, rows.filter(r => !r.undoneAt)
    .map(r => ({ id: r.id, domain: r.domain, targetId: r.targetId, beforeState: (r.beforeState ?? {}) as Record<string, unknown> })))
  // The route refuses a change trained since before it looks at the target, so that is what such a row says.
  const [lastTrained] = gone.size === 0 ? [] : await db
    .select({ startedAt: s.workoutSessions.startedAt })
    .from(s.workoutSessions)
    .where(eq(s.workoutSessions.userId, userId))
    .orderBy(desc(s.workoutSessions.startedAt))
    .limit(1)

  return rows.map(({ id, summary, appliedAt, undoneAt }) => {
    const refusal = gone.get(id)
    return {
      id, summary, appliedAt, undoneAt,
      ...(refusal && { undoGone: lastTrained && lastTrained.startedAt > appliedAt ? TRAINED_SINCE_UNDO : undoRefusalText(refusal) }),
    }
  })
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
