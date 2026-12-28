import { sql, type SQL } from 'drizzle-orm'
import type { getDb } from '../client'
import { resolveClaudeRoOwner } from '../claude-ro-owner'
import { judgeProtectedTarget, sameUserId } from '@/lib/admin-owner'
import { userWriteLockKey } from '../user-write-barrier'
import { dropUserReadMemos } from '../user-read-memo'
import { dropObservedHrDay } from '../observed-hr-day-cache'
import { lockWait } from '@/lib/coach/lock-wait'
import { BusyError } from '@trainingai/shared/errors'
import { isBoundedLockTimeout } from '@/lib/api/route-errors'

type Db = ReturnType<typeof getDb>
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * #2120 — deleting an account. The ONE write path: the user's own `DELETE /api/account` and the
 * admin console's `DELETE /api/admin/users` both reach it through `repo.deleteAccount`.
 *
 * **The schema's foreign keys decide what goes, not a list in this file.** Every table that holds a
 * user's data hangs off `users` through an `ON DELETE CASCADE` chain, so one `DELETE FROM users`
 * takes all of it — soft-deleted rows included, which matters because the export map deliberately
 * filters those out (`SOFT_DELETED`) and a deletion must not. Walking `export-map.ts` table by table
 * instead would have to re-derive the FK order Postgres already knows, and would still miss the
 * tables the export excludes but which plainly belong to the user (`oura_raw_samples`,
 * `applied_mutations`, `feedback_submissions`, `oura_tokens`, …). The export map is the test's
 * oracle instead: `account-deletion.test.ts` reads every `EXPORTED` scope back and requires zero rows.
 *
 * What the cascade cannot reach is the complement below, and the same test requires it to match
 * the live schema exactly — a table added outside the cascade fails the suite until it is classified
 * here. That is the "exhaustive by construction" property `export-map.ts` has, applied to deletion.
 *
 * One transaction. A failure anywhere rolls back everything, so a half-deleted account cannot
 * exist; the caller reports the failure and the account is exactly as it was.
 */
export const OUTSIDE_THE_CASCADE: Record<string, { disposition: 'anonymised' | 'purged' | 'not-user-data'; how: string }> = {
  // Owner, 2026-09-24: keep both, with the link to the person severed. Their FKs are SET NULL.
  ai_call_log: { disposition: 'anonymised', how: 'user_id SET NULL by its FK; token and latency counts stay' },
  error_events: { disposition: 'anonymised', how: 'user_id SET NULL by its FK; fault telemetry stays' },
  // A custom exercise is already in the catalogue every account reads, and other accounts' programs
  // and logs may name it. SET NULL by its FK (migration 202610060645).
  exercise_library: { disposition: 'anonymised', how: 'created_by SET NULL; the exercise stays in the shared catalogue' },
  // #2381. The record of what an agent did to their data must outlive them, and the table is
  // append-only (its trigger lets the FK unlink a row and nothing else). Holds no personal data.
  agent_action_log: { disposition: 'anonymised', how: 'target_user_id SET NULL by its FK; job, actor, approval link, times and counts stay' },

  // Owner, 2026-09-24: purged, because `sql_text` can carry the user's data and nulling a column
  // does not anonymise a payload. Its user column (scoped_user_id) is set only on a pivoted query, so "theirs" is defined below.
  db_query_log: { disposition: 'purged', how: 'every row when they are the claude_ro audit subject, else rows whose text names their id or email, or whose scoped_user_id is them' },
  rate_limits: { disposition: 'purged', how: 'keys naming their id or email' },
  invited_emails: { disposition: 'purged', how: 'their own email address' },
  email_normalisation_preimage: { disposition: 'purged', how: 'rows recording their email address' },

  activity_types: { disposition: 'not-user-data', how: 'shipped catalogue' },
  dietary_restrictions: { disposition: 'not-user-data', how: 'shipped catalogue' },
  exercise_gif_cache: { disposition: 'not-user-data', how: 'media cache keyed by exercise name' },
  exercise_media: { disposition: 'not-user-data', how: 'shipped exercise media' },
  schema_migrations: { disposition: 'not-user-data', how: 'migration ledger' },
  seasons: { disposition: 'not-user-data', how: 'global season definitions' },
}

/**
 * #3369 — what an admin's wipe must prove before it touches anything. Checked inside the transaction,
 * after the row lock, so an account promoted to admin or renamed between the screen and the tap is
 * judged as it is now.
 */
export interface AdminWipeGuard {
  /** The signed-in admin. They may wipe themselves or a non-admin, never another admin. */
  actingAdminId: string
  /**
   * The owner's user id (`resolveOwnerUserId()`), or null when it cannot be resolved. Required so no
   * caller can forget it: nobody but the owner may wipe the owner, and with null no admin account
   * can be wiped at all.
   */
  ownerId: string | null
  /**
   * The target's email as the admin typed it, compared server-side with case and edge spaces
   * ignored. Left out only by the long-standing "delete a signup that holds no data" path, which has
   * nothing to confirm; every wipe of an account with data sends it.
   */
  confirmEmail?: string
}

/** Why an admin wipe changed nothing. */
export type AdminWipeRefusal =
  | 'admin-target' | 'email-mismatch' | 'self' | 'actor-not-admin' | 'owner-protected' | 'owner-unresolved'

/** The row an admin wipe leaves in `agent_action_log`, written in the same transaction as the wipe. */
export interface AdminWipeAudit {
  job: 'admin-reset-user-data' | 'admin-delete-account'
  /** Who ran it, as the log's `actor` column wants it (`admin:<user id>`). */
  actor: string
}

export interface AccountDeletionResult {
  /** False when no user row matched or the deletion was refused — nothing was changed. */
  deleted: boolean
  /** True when `onlyIfNoData` was set and the account holds data, so nothing was changed (issue 2695). */
  refusedHasData?: boolean
  /** #3369: set when an admin guard refused the wipe. Nothing was changed. */
  refused?: AdminWipeRefusal
  /** #3369: rows removed from the tables that hang directly off `users`, by table (zero tables left out). */
  removed?: Record<string, number>
  /** #3369: for a reset, whether the built-in progression styles and phase sets were put back. */
  defaultsSeeded?: boolean
  /** Rows kept with the user unlinked. */
  anonymised: { aiCallLog: number; errorEvents: number; authoredExercises: number }
  /** Rows outside the cascade removed because they named this user. */
  purged: { dbQueryLog: number; rateLimits: number; invitedEmails: number; emailPreimage: number }
}

const NOT_FOUND: AccountDeletionResult = {
  deleted: false,
  anonymised: { aiCallLog: 0, errorEvents: 0, authoredExercises: 0 },
  purged: { dbQueryLog: 0, rateLimits: 0, invitedEmails: 0, emailPreimage: 0 },
}

/**
 * A heavy account cascades through hundreds of thousands of ring rows in ONE statement, and the
 * pool's 15 s `statement_timeout` is sized for request queries. `SET LOCAL` ends with the
 * transaction, so nothing else inherits it.
 */
const DELETION_STATEMENT_TIMEOUT = '120s'

const count = (r: { rowCount?: number | null; rows: unknown[] }) => r.rowCount ?? r.rows.length

/**
 * A regex matching `email` as a whole address inside free text, never as part of a longer one: a
 * substring test would let `a@b.co` purge rows about `ja@b.co` or `a@b.com`. The boundary class is
 * every character an address can contain. Only regex metacharacters are escaped — `@`, `-`, `_` and
 * `%` are literal outside a bracket expression.
 */
export function emailBoundaryPattern(email: string): string {
  const escaped = email.replace(/[.+*?^$()[\]{}|\\]/g, c => `\\${c}`)
  return `(^|[^a-z0-9._%+-])${escaped}($|[^a-z0-9._%+-])`
}

/**
 * Who the `claude_ro` audit views are scoped to. Read from the role setting the views actually use
 * as well as from the variables `bootstrapClaudeRoOwner` sets it from, because a setting written by
 * an earlier boot survives a later one with the variable unset. Either source naming the user is
 * enough: every `db_query_log` row is then a query over their data.
 */
async function auditSubjects(tx: Tx): Promise<Set<string>> {
  const subjects = new Set<string>()
  const fromEnv = resolveClaudeRoOwner()?.owner
  if (fromEnv) subjects.add(fromEnv.toLowerCase())
  const { rows } = await tx.execute<{ owner: string | null }>(sql`
    SELECT substr(c, length('app.claude_ro_owner=') + 1) AS owner
    FROM pg_db_role_setting s
    JOIN pg_roles r ON r.oid = s.setrole
    CROSS JOIN LATERAL unnest(s.setconfig) AS c
    WHERE r.rolname = 'claude_readonly' AND c LIKE 'app.claude_ro_owner=%'`)
  for (const r of rows) if (r.owner) subjects.add(r.owner.toLowerCase())
  return subjects
}

/**
 * issue 2695 — what a signup holds the moment it exists, which must not count as "data under the
 * account". `upsertUser` seeds every new user with progression styles and the built-in phase sets
 * (`is_default = true`); their child rows (`style_sets`, `program_phases`) hang off those two. These
 * are the only direct children of `users` a signup that never got in can have. `null` means the
 * whole table is seeded; a string is the condition that picks out rows the person made themselves.
 */
const SIGNUP_SEEDED_ROOTS = new Map<string, string | null>([
  ['progression_styles', null],
  ['phase_sets', 'is_default = false'],
])

/**
 * issue 2695 — which of these accounts hold data. "Data" is what `deleteAccount` removes through the
 * cascade: every table whose foreign key to `users` is `ON DELETE CASCADE`, read from the live
 * schema the way the deletion test reads it (`cascadeClosure`), so a table added later is covered
 * without touching a list here. A row in any deeper table implies a row in one of these direct
 * children, so checking the direct children is complete. Tables kept with the user unlinked
 * (`ON DELETE SET NULL`) are not data under the account. Fails closed: if the schema read finds no
 * cascade table at all it throws rather than answer "no data".
 */
type CascadeRoot = { tbl: string; col: string; bare: string }

/** Every table whose foreign key to `users` is `ON DELETE CASCADE`, read from the live schema. */
async function cascadeRoots(db: Db | Tx, who: string): Promise<CascadeRoot[]> {
  const { rows: fks } = await db.execute<CascadeRoot>(sql`
    SELECT format('%I', cl.relname) AS tbl, format('%I', a.attname) AS col, cl.relname::text AS bare
    FROM pg_constraint con
    JOIN pg_class cl ON cl.oid = con.conrelid
    JOIN pg_class pc ON pc.oid = con.confrelid
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
    WHERE con.contype = 'f' AND con.confdeltype = 'c' AND array_length(con.conkey, 1) = 1
      AND pc.relname = 'users' AND pc.relnamespace = 'public'::regnamespace
      AND cl.relnamespace = 'public'::regnamespace
    ORDER BY cl.relname`)
  if (fks.length === 0) throw new Error(`${who}: no cascade foreign keys to users found`)
  return fks
}

/** One `SELECT <fk>::text AS uid` per cascade table that holds data; `filter` limits it to some accounts. */
function dataParts(fks: CascadeRoot[], filter: (col: string) => SQL) {
  return fks.flatMap(({ tbl, col, bare }) => {
    const seeded = SIGNUP_SEEDED_ROOTS.get(bare)
    if (seeded === null) return []
    // Identifiers come from the catalogue through format('%I'); the ids are bound parameters.
    const extra = seeded ? sql` AND ${sql.raw(seeded)}` : sql``
    return [sql`SELECT ${sql.raw(col)}::text AS uid FROM ${sql.raw(tbl)} WHERE ${filter(col)}${extra}`]
  })
}

export async function usersWithData(db: Db | Tx, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const fks = await cascadeRoots(db, 'usersWithData')
  const ids = sql`ARRAY[${sql.join(userIds.map(u => sql`${u}`), sql`, `)}]::uuid[]`
  const parts = dataParts(fks, col => sql`${sql.raw(col)} = ANY(${ids})`)
  const { rows } = await db.execute<{ uid: string }>(sql`SELECT DISTINCT uid FROM (${sql.join(parts, sql` UNION ALL `)}) t`)
  return new Set(rows.map(r => r.uid))
}

/**
 * #4141 — how many inactive accounts hold no data: the admin console's "Pending approval" group, the
 * same `usersWithData` rule, counted in the database. Two statements (the live-schema read for the
 * cascade tables, then one count) instead of three, and no account id travels in the query. The
 * table list is read from the live schema on purpose, so it cannot be folded into one static statement.
 */
export async function countPendingApprovalUsers(db: Db | Tx): Promise<number> {
  const fks = await cascadeRoots(db, 'countPendingApprovalUsers')
  const parts = dataParts(fks, col => sql`${sql.raw(col)} IN (SELECT id FROM users WHERE is_active = false)`)
  const held = parts.length > 0
    ? sql`WITH held AS (SELECT DISTINCT uid FROM (${sql.join(parts, sql` UNION ALL `)}) t)`
    : sql`WITH held AS (SELECT NULL::text AS uid WHERE false)`
  const { rows: [row] } = await db.execute<{ n: number }>(sql`
    ${held}
    SELECT count(*)::int AS n FROM users u
    LEFT JOIN held ON held.uid = u.id::text
    WHERE u.is_active = false AND held.uid IS NULL`)
  return row?.n ?? 0
}

/**
 * #3369 — how many rows each table hanging directly off `users` holds for this user, for the audit
 * row. Direct children only: a deeper table's rows (a set under its exercise log) go with their
 * parent and are not counted separately, so this is "rows the wipe took at the top of each chain",
 * not a count of every row. Tables with nothing are left out.
 */
async function countDirectRows(tx: Tx, userId: string): Promise<Record<string, number>> {
  const fks = await cascadeRoots(tx, 'countDirectRows')
  const parts = fks.map(({ tbl, col, bare }) =>
    sql`SELECT ${bare}::text AS t, count(*)::int AS n FROM ${sql.raw(tbl)} WHERE ${sql.raw(col)} = ${userId}`)
  const { rows } = await tx.execute<{ t: string; n: number }>(sql`SELECT t, n FROM (${sql.join(parts, sql` UNION ALL `)}) c WHERE n > 0 ORDER BY t`)
  return Object.fromEntries(rows.map(r => [r.t, r.n]))
}

/** The part of a `users` row that a reset keeps: how the person signs in, and the admin's switches. */
type KeptAccount = {
  id: string; oauth_sub: string | null; email: string; name: string | null; password_hash: string | null
  is_active: boolean; is_admin: boolean; created_at: Date; timezone: string
}
type KeptIdentity = { user_id: string; provider: string; subject: string; email: string | null; created_at: Date }

/** The guard of an admin wipe, judged against the locked row. `null` means go ahead. */
function judgeGuard(
  guard: AdminWipeGuard | undefined, userId: string, me: { email: string; is_admin: boolean },
  actor: { is_admin: boolean; is_active: boolean } | undefined, mayWipeSelf: boolean,
): AdminWipeRefusal | null {
  if (!guard) return null
  // The acting admin is judged on the row locked in THIS transaction, not on what the route read a
  // moment ago: an admin demoted or deactivated in between does nothing.
  if (!actor || !actor.is_admin || !actor.is_active) return 'actor-not-admin'
  const protectedTarget = judgeProtectedTarget(guard.actingAdminId, userId, me.is_admin, guard.ownerId)
  if (protectedTarget) return protectedTarget
  if (me.is_admin && !sameUserId(userId, guard.actingAdminId)) return 'admin-target'
  if (sameUserId(userId, guard.actingAdminId) && !mayWipeSelf) return 'self'
  if (guard.confirmEmail === undefined) return null
  return guard.confirmEmail.trim().toLowerCase() === me.email.trim().toLowerCase() ? null : 'email-mismatch'
}

async function writeAudit(
  tx: Tx, audit: AdminWipeAudit, args: { targetUserId: string; keepsLink: boolean; removed: Record<string, number>; result: AccountDeletionResult },
) {
  const total = Object.values(args.removed).reduce((a, b) => a + b, 0)
  // Not run through `redactActionParameters`: it drops any key that looks like a credential, which
  // would erase `native_refresh_tokens` and `oura_tokens` from `removed`. Everything here is an id,
  // a table name from the catalogue or a count, so there is nothing for it to protect.
  // The log's target link is SET NULL when the account is deleted, so a deletion's row names the
  // target in `parameters` as well (an id is not personal data; the email is left out on purpose).
  await tx.execute(sql`
    INSERT INTO agent_action_log (job, parameters, actor, target_user_id, finished_at, outcome, affected_rows)
    VALUES (${audit.job},
            ${JSON.stringify({
              targetUserId: args.targetUserId,
              removed: args.removed,
              anonymised: args.result.anonymised,
              purged: args.result.purged,
            })}::jsonb,
            ${audit.actor},
            ${args.keepsLink ? args.targetUserId : null},
            now(), 'succeeded', ${total})`)
}

export const ACCOUNT_DELETION_BUSY = 'Your account could not be deleted right now because it is busy saving another change. Nothing was deleted; try again in a moment.'

interface EraseOpts {
  auditSubjectIds?: readonly string[]
  onlyIfNoData?: boolean
  guard?: AdminWipeGuard
  audit?: AdminWipeAudit
  /** #3369: keep the account — put the signing-in half of the row back after the cascade. */
  keepAccount?: boolean
}

/**
 * The one erase. Both the deletion and the admin reset run it, so what a reset removes is what a
 * deletion removes by construction: the same `DELETE FROM users` cascade, the same purge of rows
 * outside it. A reset differs only in that it copies the signing-in half of the users row and its
 * identities first and puts them back, under the same id, before the transaction ends.
 */
async function erase(db: Db, userId: string, opts: EraseOpts): Promise<AccountDeletionResult> {
  let result: AccountDeletionResult
  try {
    result = await eraseInTransaction(db, userId, opts)
  } catch (err) {
    // #4162: a deletion that gave up waiting for a lock rolled back whole: nothing was deleted. Answer "busy".
    if (!opts.keepAccount && isBoundedLockTimeout(err)) throw new BusyError(ACCOUNT_DELETION_BUSY)
    throw err
  }
  // #3793: after the commit, so a read between the erase and here cannot refill from the old rows.
  dropUserReadMemos(userId)
  // #5279: a reset keeps the user id, so the kept heart-rate counts would answer for the erased rows.
  dropObservedHrDay(userId)
  return result
}

function eraseInTransaction(db: Db, userId: string, opts: EraseOpts): Promise<AccountDeletionResult> {
  return db.transaction(async tx => {
    // The row lock serialises two deletions of the same account, and it makes every concurrent
    // write that references this user wait for the outcome: an FK insert takes KEY SHARE on the
    // users row, which FOR UPDATE blocks. When this commits, those writes fail on the FK rather
    // than recreating rows for an account that no longer exists.
    // #3369 (e): a reset waits for the covered writes already in flight and holds off new ones until
    // it commits (`user-write-barrier.ts`). Before the row lock, so a waiter never holds a row the
    // writer needs. lock_timeout turns an unexpectedly long write into an error, not a hang.
    if (opts.keepAccount) {
      await tx.execute(sql`SET LOCAL lock_timeout = '15s'`)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userWriteLockKey(userId)}, 0))`)
      await tx.execute(sql`SET LOCAL lock_timeout = 0`)
    }
    // #4162: a plain deletion waits for any lock (the user row, a program a save holds, a plan row the cascade
    // meets) at most as long as the other writers do, then rolls back whole and answers busy. It changes how long
    // the deletion waits and what it answers when it gives up, never what it deletes. A wipe (`keepAccount`) keeps
    // its own bounds above.
    if (!opts.keepAccount) {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${lockWait.ms}ms`}, true)`)
    }
    // With an admin guard the acting admin's row is locked in the same statement, in id order (two
    // admins acting on each other cannot deadlock), so it is judged as it is at commit time.
    const lockIds = opts.guard && !sameUserId(opts.guard.actingAdminId, userId) ? [userId, opts.guard.actingAdminId] : [userId]
    const { rows: locked } = await tx.execute<KeptAccount>(sql`
      SELECT id, oauth_sub, email, name, password_hash, is_active, is_admin, created_at, timezone
      FROM users WHERE id IN (${sql.join(lockIds.map(i => sql`${i}::uuid`), sql`, `)}) ORDER BY id FOR UPDATE`)
    const me = locked.find(r => sameUserId(r.id, userId))
    const actor = opts.guard ? locked.find(r => sameUserId(r.id, opts.guard!.actingAdminId)) : undefined
    if (!me) return NOT_FOUND

    const refused = judgeGuard(opts.guard, userId, me, actor, opts.keepAccount === true)
    if (refused) return { ...NOT_FOUND, refused }

    // issue 2695: checked AFTER the row lock, so a write that references this user is either already
    // visible here or waits for the outcome and then fails on the FK. The admin route sets this; a
    // person deleting their own account does not.
    if (opts.onlyIfNoData && (await usersWithData(tx, [userId])).has(userId)) {
      return { ...NOT_FOUND, refusedHasData: true }
    }

    await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${DELETION_STATEMENT_TIMEOUT}'`))
    // The food FKs (migration 202610060645) are NO ACTION DEFERRABLE: checked at COMMIT, after the
    // cascade has removed both sides. A reference from ANOTHER account's row survives to COMMIT and
    // fails the whole deletion — closed, never by deleting their row.
    await tx.execute(sql`SET CONSTRAINTS ALL DEFERRED`)

    // #4157: the person's programs, in id order, before the cascade deletes them in the scan's order. An exercise
    // rename locks every program that holds the old name in id order (#4096); a cascade that reached the higher
    // program first and then wanted the lower met it crosswise (40P01, reproduced gated in
    // `account-deletion-rename-lock-order-4157.test.ts`). Taking them here puts the deletion on the same ladder,
    // so whichever side comes second waits at the first program holding nothing the other wants. Its wait is
    // bounded by the `lock_timeout` set above for a plain deletion (#4162).
    await tx.execute(sql`SELECT id FROM programs WHERE user_id = ${userId} ORDER BY id FOR NO KEY UPDATE`)

    const id = userId.toLowerCase()
    const email = me.email.trim().toLowerCase()
    const subjects = opts.auditSubjectIds
      ? new Set(opts.auditSubjectIds.map(s => s.toLowerCase()))
      : await auditSubjects(tx)

    const removed = opts.audit ? await countDirectRows(tx, userId) : {}
    const { rows: identities } = opts.keepAccount
      ? await tx.execute<KeptIdentity>(sql`
          SELECT user_id, provider, subject, email, created_at FROM auth_identities WHERE user_id = ${userId}`)
      : { rows: [] as KeptIdentity[] }

    const { rows: [ai] } = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM ai_call_log WHERE user_id = ${userId}`)
    const { rows: [ee] } = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM error_events WHERE user_id = ${userId}`)
    const { rows: [ex] } = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM exercise_library WHERE created_by = ${userId}`)

    // An empty email would make the boundary pattern match nearly any text, so it matches nothing.
    const pattern = email.length > 0 ? emailBoundaryPattern(email) : null
    const names = (column: string) => {
      const col = sql.raw(`lower(coalesce(${column}, ''))`)
      return pattern
        ? sql`(strpos(${col}, ${id}) > 0 OR ${col} ~ ${pattern})`
        : sql`strpos(${col}, ${id}) > 0`
    }

    // The audit subject's own queries all read their data, so they all go. A query scoped to
    // another user who filed feedback (#2119) read that user's data, not the subject's: it is the
    // trace #3357 keeps, and it stays until that user's own account goes.
    const dbQueryLog = await tx.execute(subjects.has(id)
      ? sql`DELETE FROM db_query_log WHERE scoped_user_id IS NULL OR scoped_user_id = ${userId}`
      : sql`DELETE FROM db_query_log WHERE ${names('sql_text')} OR ${names('error')} OR scoped_user_id = ${userId}`)
    const nothing = { rowCount: 0, rows: [] }
    const invitedEmails = email
      ? await tx.execute(sql`DELETE FROM invited_emails WHERE lower(trim(email)) = ${email}`)
      : nothing
    const emailPreimage = email
      ? await tx.execute(sql`
          DELETE FROM email_normalisation_preimage
          WHERE lower(trim(old_email)) = ${email} OR lower(trim(new_email)) = ${email}`)
      : nothing

    const gone = await tx.execute(sql`DELETE FROM users WHERE id = ${userId} RETURNING id`)
    if (count(gone) !== 1) throw new Error(`account deletion: expected to delete 1 users row, deleted ${count(gone)}`)

    if (opts.keepAccount) {
      // The same id, so the person's sign-ins still resolve to this account and the admin flag and
      // active state are exactly what they were. `sessions_valid_from` is the cut-off every earlier
      // session and native token is refused against; everything else takes its column default.
      const back = await tx.execute(sql`
        INSERT INTO users (id, oauth_sub, email, name, password_hash, is_active, is_admin, created_at, timezone, sessions_valid_from)
        VALUES (${me.id}, ${me.oauth_sub}, ${me.email}, ${me.name}, ${me.password_hash}, ${me.is_active}, ${me.is_admin},
                ${me.created_at}, ${me.timezone}, clock_timestamp())
        RETURNING id`)
      if (count(back) !== 1) throw new Error(`account reset: expected to restore 1 users row, restored ${count(back)}`)
      for (const row of identities) {
        const put = await tx.execute(sql`
          INSERT INTO auth_identities (user_id, provider, subject, email, created_at)
          VALUES (${row.user_id}, ${row.provider}, ${row.subject}, ${row.email}, ${row.created_at})`)
        if (count(put) !== 1) throw new Error('account reset: an identity was not restored')
      }
    }

    // Last, so the window in which a concurrent request can write a fresh key for this user is as
    // short as this transaction allows. The route also waits for its own limiter write first. A key
    // that still lands afterwards ages out in the limiter's own two-day prune.
    const rateLimits = await tx.execute(sql`DELETE FROM rate_limits WHERE ${names('key')}`)

    const result: AccountDeletionResult = {
      deleted: true,
      anonymised: { aiCallLog: ai.n, errorEvents: ee.n, authoredExercises: ex.n },
      purged: {
        dbQueryLog: count(dbQueryLog),
        rateLimits: count(rateLimits),
        invitedEmails: count(invitedEmails),
        emailPreimage: count(emailPreimage),
      },
    }
    if (opts.audit) {
      // Inside the transaction: a wipe that cannot be recorded does not happen.
      await writeAudit(tx, opts.audit, { targetUserId: userId, keepsLink: opts.keepAccount === true, removed, result })
      result.removed = removed
    }
    return result
  })
}

export async function deleteAccount(
  db: Db,
  userId: string,
  opts: { auditSubjectIds?: readonly string[]; onlyIfNoData?: boolean; guard?: AdminWipeGuard; audit?: AdminWipeAudit } = {},
): Promise<AccountDeletionResult> {
  return erase(db, userId, opts)
}

/**
 * #3369 — erase everything an account holds and keep the account. Exactly `deleteAccount`'s erase,
 * then the users row and its sign-in identities back under the same id. One transaction: a failure
 * anywhere leaves the account exactly as it was, and no reader ever sees the user missing.
 *
 * What stays: the id, email, provider name, password hash, Google subject, `is_admin`, `is_active`,
 * `created_at`, the timezone (a reset to the default would date every new log in the wrong day), and
 * every `auth_identities` row. What goes is everything else, including profile, goals, preferences
 * and friend code. Sessions issued before the reset are refused (`sessions_valid_from`), and the
 * cascade has already deleted the native refresh tokens, so every device is signed out.
 */
export async function resetAccountData(
  db: Db,
  userId: string,
  opts: { auditSubjectIds?: readonly string[]; guard: AdminWipeGuard; audit: AdminWipeAudit },
): Promise<AccountDeletionResult> {
  return erase(db, userId, { ...opts, keepAccount: true })
}
