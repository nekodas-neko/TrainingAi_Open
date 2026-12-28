// #5019 — keys for a person's own AI assistant (`assistant_keys`). Server-only: no local-store
// domain, not exported (credential material), and claude_ro shows every column except `key_hash`.
//
// **No function returns `key_hash`**, and no error from here carries it: a failed query's error
// holds its parameters, so the two statements that take a hash replace it (`withoutParams`).
//
// **Every function but one is scoped to the caller's user.** The exception is
// `findLiveAssistantKeyByHash`: a presented key is how the server learns who is asking.
import { and, count, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { MAX_LIVE_ASSISTANT_KEYS, type AssistantKeyAreas } from '@trainingai/shared/assistant/key'
import { UserFacingError, isUserFacingError } from '@trainingai/shared/errors'
import type { getDb } from '../client'
import * as s from '../schema'
import type { AssistantKeyHash } from '@/lib/auth/assistant-key-hash'
import { signedInBeforeCutoff, signedInBeforeSignInCutoff } from '@/lib/auth/session-cutoff'

type Db = ReturnType<typeof getDb>
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** How long a revoked or expired key stays on the list, so the person can see it ended. */
const ENDED_KEY_DAYS = 30

/** A stored key, without its hash. */
export interface AssistantKey {
  id: string
  userId: string
  name: string
  last4: string
  areas: AssistantKeyAreas
  createdAt: Date
  lastUsedAt: Date | null
  expiresAt: Date | null
  revokedAt: Date | null
}

export interface CreateAssistantKeyInput {
  userId: string
  name: string
  /** From `hashAssistantKey(raw)`. The raw key is never passed to the data layer. */
  keyHash: AssistantKeyHash
  /** The raw key's last four characters. */
  last4: string
  areas: AssistantKeyAreas
  /** Null or absent: the key does not expire. */
  expiresAt?: Date | null
  /** The creating session's `signedInAt`, re-checked against the account's cut-offs inside the
   *  create. Absent on an account with a cut-off, the create is refused. */
  signedInAt?: number
}

const t = s.assistantKeys
const COLUMNS = {
  id: t.id,
  userId: t.userId,
  name: t.name,
  last4: t.last4,
  areas: t.areas,
  createdAt: t.createdAt,
  lastUsedAt: t.lastUsedAt,
  expiresAt: t.expiresAt,
  revokedAt: t.revokedAt,
}

const toKey = (r: Record<keyof typeof COLUMNS, unknown>): AssistantKey => r as AssistantKey

/** Not revoked and not past its expiry, by the database's clock. */
const live = () => and(isNull(t.revokedAt), or(isNull(t.expiresAt), gt(t.expiresAt, sql`now()`)))

/** Run a statement that takes a hash, and drop the parameters from anything it throws. */
async function withoutParams<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (isUserFacingError(err)) throw err
    const e = err as { code?: unknown; cause?: { code?: unknown } }
    const code = e.cause?.code ?? e.code
    throw Object.assign(new Error(`${what} failed${typeof code === 'string' ? ` (${code})` : ''}`), { code })
  }
}

/** A new key. Refused with a 409 when the account already has `MAX_LIVE_ASSISTANT_KEYS` live ones;
 *  one create per account at a time, so two at once cannot both take the last place. */
export async function createAssistantKey(db: Db, input: CreateAssistantKeyInput): Promise<AssistantKey> {
  return withoutParams('createAssistantKey', () => db.transaction(async tx => {
    // The id is cast so that every spelling of one account takes the same lock.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('assistant-key'), hashtext(${input.userId}::uuid::text))`)
    // A password change, a takeover or a switch-off writes the user row and then revokes the keys,
    // in one transaction. The share lock makes this create wait for one in flight and then read what
    // it wrote, or makes it wait for this create and then revoke the new key.
    const [account] = await tx
      .select({
        isActive: s.users.isActive,
        sessionsValidFrom: s.users.sessionsValidFrom,
        signInsValidFrom: s.users.signInsValidFrom,
      })
      .from(s.users)
      .where(eq(s.users.id, input.userId))
      .for('share')
    if (!account?.isActive
      || signedInBeforeCutoff(input.signedInAt, account.sessionsValidFrom)
      || signedInBeforeSignInCutoff(input.signedInAt, account.signInsValidFrom)) {
      throw new UserFacingError('Sign in again to make a key.', 401)
    }
    const [{ n }] = await tx.select({ n: count() }).from(t).where(and(eq(t.userId, input.userId), live()))
    if (n >= MAX_LIVE_ASSISTANT_KEYS) {
      throw new UserFacingError(`You already have ${MAX_LIVE_ASSISTANT_KEYS} keys. Revoke one to make another.`, 409)
    }
    const [row] = await tx.insert(t)
      .values({
        userId: input.userId,
        name: input.name.trim(),
        keyHash: input.keyHash,
        last4: input.last4,
        areas: [...new Set<string>(input.areas)],
        expiresAt: input.expiresAt ?? null,
      })
      .returning(COLUMNS)
    return toKey(row)
  }))
}

/** The caller's live keys and those that ended in the last `ENDED_KEY_DAYS`, newest first. */
export async function listAssistantKeys(db: Db, userId: string): Promise<AssistantKey[]> {
  const since = sql`now() - make_interval(days => ${ENDED_KEY_DAYS})`
  const rows = await db.select(COLUMNS).from(t)
    .where(and(
      eq(t.userId, userId),
      or(isNull(t.revokedAt), gt(t.revokedAt, since)),
      or(isNull(t.expiresAt), gt(t.expiresAt, since)),
    ))
    .orderBy(desc(t.createdAt), desc(t.id))
  return rows.map(toKey)
}

/** True when the caller's key was revoked now; false when it is not theirs or already revoked. */
export async function revokeAssistantKey(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.update(t)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(t.id, id), eq(t.userId, userId), isNull(t.revokedAt)))
    .returning({ id: t.id })
  return rows.length === 1
}

/** Revokes every live key of one account. Called inside the transaction that cuts off the account's
 *  other ways in, after its write to the user row (see `createAssistantKey`). */
export async function revokeEveryAssistantKey(tx: Tx, userId: string): Promise<number> {
  const rows = await tx.update(t)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(t.userId, userId), live()))
    .returning({ id: t.id })
  return rows.length
}

/** The key a presented hash names, only if it works now: not revoked, not expired, and its account
 *  switched on. `null` for every other case, so a caller cannot answer them differently. The one
 *  unscoped read; see the header. */
export async function findLiveAssistantKeyByHash(db: Db, keyHash: AssistantKeyHash): Promise<AssistantKey | null> {
  return withoutParams('findLiveAssistantKeyByHash', async () => {
    const [row] = await db.select(COLUMNS).from(t)
      .innerJoin(s.users, eq(s.users.id, t.userId))
      .where(and(eq(t.keyHash, keyHash), eq(s.users.isActive, true), live()))
      .limit(1)
    return row ? toKey(row) : null
  })
}

/** Records that the caller's key was used, writing at most once a minute. True when it wrote. */
export async function touchAssistantKeyLastUsed(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.update(t)
    .set({ lastUsedAt: sql`now()` })
    .where(and(
      eq(t.id, id),
      eq(t.userId, userId),
      or(isNull(t.lastUsedAt), lt(t.lastUsedAt, sql`now() - interval '1 minute'`)),
    ))
    .returning({ id: t.id })
  return rows.length === 1
}
