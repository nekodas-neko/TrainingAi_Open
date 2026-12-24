import { and, eq, isNull, sql } from 'drizzle-orm'
import * as s from '@/lib/data/postgres/schema'
import { fieldsMatchDomain, type CoachPatch, type CoachPatchDomain } from './patch'
import { driftAgainst, undoRefused } from './domains/types'
import type { ApplyOutcome, Db, DomainHandler, UndoCandidate, UndoOutcome, UndoRefused } from './domains/types'
import { sessionExerciseHandler } from './domains/session-exercise'
import { nutritionTargetsHandler, userGoalsHandler } from './domains/goals'
import { injuryHandler } from './domains/injury'
import { wholeGoal } from './domains/goals'
import { programPhaseHandler } from './domains/program-phase'
import { earlyDeloadHandler } from './domains/early-deload'
import { liftPreferenceHandler, StaleLiftPreference, StartingEstimatesUnreadable, type LiftPreferenceSource } from './domains/lift-preference'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { isLockWaitTimeout } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { lockAccountRow, withDomainLock } from './lock-wait'

export type { ApplyOutcome } from './domains/types'

/**
 * `today` is a parameter rather than something a handler computes, because a date computed inside
 * the write path is a date computed in whatever timezone the server happens to be in. `early_deload`
 * and `injury` read it — they stamp a start day and a recovered day — but every entry point takes it so
 * the next date-bearing domain cannot quietly reintroduce the bug.
 */
export function handlerFor(
  domain: CoachPatchDomain,
  today: string = todayInTz(DEFAULT_TZ),
  timezone: string = DEFAULT_TZ,
  source: LiftPreferenceSource = 'coach',
): DomainHandler {
  const handlers: Record<CoachPatchDomain, DomainHandler> = {
    session_exercise: sessionExerciseHandler,
    nutrition_targets: nutritionTargetsHandler,
    user_goals: userGoalsHandler,
    injury: injuryHandler(today),
    program_phase: programPhaseHandler,
    early_deload: earlyDeloadHandler(today, timezone),
    // The bar's basis reads (1RM, estimates, records) go through the repository, as every other
    // reader of them does. Imported lazily so the Coach's apply path does not load the whole
    // repository for the domains that never need it.
    lift_preference: liftPreferenceHandler(async () => (await import('@/lib/data')).getRepository(), today, source, timezone),
  }
  return handlers[domain]
}

/** #4547: what the retryable refusal says when the starting 1RMs could not be read. */
export const STARTING_ESTIMATES_BUSY_MESSAGE = 'Could not read your starting weights just now. Nothing was changed; try again in a moment.'

/**
 * Apply the accepted subset of a Coach patch.
 *
 * The model is not in this path. It proposed the patch; the user chose which rows to accept; this
 * writes them. That separation is what makes the write testable without an LLM, and is why the
 * SDK's tool-approval flow was not used — `ToolApprovalResponse` is binary and cannot carry a
 * per-row selection.
 *
 * Per-domain work lives in `domains/`; this owns the parts that must be identical everywhere:
 * the domain/field agreement check, the `coach_changes` record, and the shape of every refusal.
 */
export async function applyCoachPatch(
  db: Db,
  userId: string,
  patch: CoachPatch,
  acceptedIds: string[],
  today?: string,
  timezone?: string,
  /** #3890: the weekly check-in applies its lift changes through this same path, stamped as its own. */
  opts: { source?: LiftPreferenceSource } = {},
): Promise<ApplyOutcome> {
  const accepted = patch.changes.filter(c => acceptedIds.includes(c.id))
  if (accepted.length === 0) return { ok: false, reason: 'invalid', detail: 'No changes accepted' }

  // A model that mixes domains would otherwise be able to aim a calorie field at an exercise row.
  if (!fieldsMatchDomain(patch)) {
    return { ok: false, reason: 'invalid', detail: 'Those fields do not belong to that domain' }
  }

  const handler = handlerFor(patch.domain, today, timezone, opts.source)
  try {
    if (handler.transactional) return await applyInTransaction(db, userId, patch, accepted, handler)
    return await applyOutsideTransaction(db, userId, patch, accepted, handler)
  } catch (err) {
    // #4080: gave up waiting for a lock. Every domain's apply is now one transaction with its `coach_changes`
    // record (#4411; the lift preference always was), or a savepoint in a caller's, so a lock timeout (55P03),
    // a statement timeout (57014) or a deadlock (40P01) anywhere in it rolls everything back: "nothing was
    // changed" holds for all of them, and the same request can be sent again. A caller that holds its own
    // transaction (the weekly check-in) gets the refusal and fails as a whole.
    // Reported, so a lock that stays held shows up: 57014 is also any slow statement.
    // #4547: the starting 1RMs could not be read; nothing was written, and the same request can be sent again.
    if (err instanceof StartingEstimatesUnreadable) return { ok: false, reason: 'busy', detail: STARTING_ESTIMATES_BUSY_MESSAGE }
    if (isLockWaitTimeout(err)) {
      reportServerError(err, { userId, url: '/api/coach/apply' })
      return { ok: false, reason: 'busy' }
    }
    throw err
  }
}

/**
 * #4411: the domain's write and its `coach_changes` record in ONE transaction. They used to commit apart:
 * the handler's own transaction (`withDomainLock`) committed the change, and a failure of the record's
 * insert after that left the change in effect with no history row, so no Undo and a gap in History.
 *
 * The handler gets the transaction as its `db`, so its own `withDomainLock` is a savepoint in this one and
 * its lock lasts to the commit, covering the record too. A refusal after the handler has written rolls back
 * what it wrote. A handler that is not `transactional` keeps its own undo path (`undoCoachChange` takes the
 * same domain lock); that flag is not what this is.
 */
async function applyOutsideTransaction(
  db: Db, userId: string, patch: CoachPatch, accepted: CoachPatch['changes'], handler: DomainHandler,
): Promise<ApplyOutcome> {
  try {
    return await db.transaction(async tx => {
      const t = tx as unknown as Db
      // The record names the user (a foreign key: a key-share lock on the `users` row), and it is now written
      // while the domain's own rows are held. An account deletion holds the `users` row and then wants the
      // person's programs, so holding a program and then wanting the user row would be one side of a cycle with
      // it (#4162). The user row comes first, as in the ladder in docs/lift-write-lock-order.md. An account that
      // is gone has nothing to apply to.
      if (!await lockAccountRow(t, userId)) return { ok: false as const, reason: 'not_found' as const }
      const result = await handler.apply(t, userId, patch, accepted)
      if (!result.ok) throw new Refused(result)
      // The record holds what was written where that differs from what was asked (#4452): Undo compares the row
      // with these values. A change that wrote nothing is left out of it.
      const written = result.recorded
        ? { ...patch, changes: patch.changes.flatMap(c => accepted.includes(c) ? result.recorded!.filter(r => r.id === c.id) : [c]) }
        : patch
      const inserted = await t
        .insert(s.coachChanges)
        .values({
          userId,
          domain: patch.domain,
          targetId: result.targetId,
          patch: written,
          acceptedIds: accepted.map(c => c.id),
          beforeState: result.beforeState,
          summary: result.summary,
          // The column's default is `now()`, which is the moment this TRANSACTION began, before the wait for the
          // domain lock. Taps that start in one order and take the lock in another would then be recorded in the
          // wrong order, and Undo (newest first, by this stamp) would unwind them out of sequence and leave the
          // change in place. The clock at the insert is taken under the lock, so it follows the order of the writes.
          appliedAt: sql`clock_timestamp()`,
        })
        .returning({ id: s.coachChanges.id })
      if (inserted.length !== 1) throw new Error('coach_changes insert wrote no row')
      return { ok: true as const, changeId: inserted[0].id, summary: result.summary }
    })
  } catch (err) {
    if (err instanceof Refused) return err.outcome
    throw err
  }
}

/** A refusal from inside a transaction: nothing the handler wrote survives it. */
class Refused extends Error {
  constructor(readonly outcome: Exclude<ApplyOutcome, { ok: true }>) { super(outcome.reason) }
}

/** The same for an Undo, whose refusals are `UndoRefused`. */
class UndoRolledBack extends Error {
  constructor(readonly outcome: UndoRefused) { super(outcome.reason) }
}

/**
 * #3896 step 5: the handler's writes and the `coach_changes` record in one transaction. A refusal the
 * handler returns after it has written, or a stale row it throws on, rolls back everything, so the
 * history never records a change the rows do not hold, nor the rows a change the history lacks.
 */
async function applyInTransaction(
  db: Db, userId: string, patch: CoachPatch, accepted: CoachPatch['changes'], handler: DomainHandler,
): Promise<ApplyOutcome> {
  try {
    // Pool reads the apply needs happen here, before a connection is held for the transaction.
    const prepared = await handler.prepare?.(db, userId, patch)
    return await db.transaction(async tx => {
      const t = tx as unknown as Db
      const result = await handler.apply(t, userId, patch, accepted, prepared)
      if (!result.ok) throw new Refused(result)
      const inserted = await t.insert(s.coachChanges).values({
        userId,
        domain: patch.domain,
        targetId: result.targetId,
        patch,
        acceptedIds: accepted.map(c => c.id),
        beforeState: result.beforeState,
        summary: result.summary,
        // Stamped at the insert, under the lift lock, like every other domain's record (see above): `now()` is the
        // start of the transaction, before the wait for the lock, and Undo orders history by this stamp.
        appliedAt: sql`clock_timestamp()`,
      }).returning({ id: s.coachChanges.id })
      if (inserted.length !== 1) throw new Error('coach_changes insert wrote no row')
      return { ok: true as const, changeId: inserted[0].id, summary: result.summary }
    })
  } catch (err) {
    if (err instanceof Refused) return err.outcome
    if (err instanceof StaleLiftPreference) return { ok: false, reason: 'stale', drift: err.drift }
    throw err
  }
}

/** #5141: whether this person's target was deleted, as the domain that owns the row answers it (`targetGone`). */
export async function coachTargetGone(db: Db, userId: string, domain: CoachPatchDomain, targetId: string): Promise<boolean> {
  return await handlerFor(domain)?.targetGone?.(db, userId, targetId) ?? false
}

/**
 * #5156: which of these changes' Undo can only be refused because the target was deleted, asked of each
 * domain once for all of its changes.
 */
export async function coachUndoGone(
  db: Db, userId: string, changes: (UndoCandidate & { domain: string })[],
): Promise<Map<string, UndoRefused>> {
  const byDomain = Map.groupBy(changes, c => c.domain as CoachPatchDomain)
  const answers = await Promise.all([...byDomain].map(async ([domain, rows]) =>
    await handlerFor(domain)?.undoGone?.(db, userId, rows) ?? new Map<string, UndoRefused>()))
  return new Map(answers.flatMap(a => [...a]))
}

/**
 * Undo restores the `before_state` captured when the change was applied.
 *
 * The window — "until the next workout started after the change" — is enforced by the route,
 * which knows the user's sessions. This function does the restore.
 */
export async function undoCoachChange(db: Db, userId: string, changeId: string): Promise<UndoOutcome> {
  const [record] = await db
    .select()
    .from(s.coachChanges)
    .where(and(eq(s.coachChanges.id, changeId), eq(s.coachChanges.userId, userId)))
    .limit(1)

  if (!record) return { ok: false, reason: 'not_found' }
  if (record.undoneAt) return undoRefused('alreadyUndone', 'Already undone')

  // No `today` needed: undo restores the `beforeState` captured at apply time and never reads
  // the clock.
  const handler = handlerFor(record.domain as CoachPatchDomain)
  if (!handler) return undoRefused('unreadableChange', 'This change can no longer be undone')

  // Q-468: refuse a moved target on the way back, exactly as apply refuses a moved base. Undo used
  // to read its `beforeState` and write it over whatever was there — measured inside the Coach's
  // own flow, two stacked changes on one exercise, undoing the FIRST returned the row to its
  // original value while the history still showed the second as in effect, and undoing both left a
  // value the user never chose.
  //
  // Comparing against `to` rather than `from` is what makes this the mirror of apply, and it
  // enforces reverse order as a consequence wherever two changes touch the same field: the older
  // one no longer matches what the target holds until the newer one has been undone.
  const accepted = (record.patch as CoachPatch | null)?.changes ?? []
  const acceptedIds = new Set(record.acceptedIds ?? [])
  const applied = acceptedIds.size > 0 ? accepted.filter(c => acceptedIds.has(c.id)) : accepted
  const checkDrift = async (q: Db): Promise<UndoRefused | null> => {
    if (applied.length > 0) {
      const current = await handler.currentState(q, userId, record.targetId)
      // A null map means there is nothing to compare — the target is gone, or was never a row. Undo
      // still runs: a removal's undo re-inserts exactly the row that is missing.
      if (current) {
        // Only fields the handler actually reports as state. The rest — `removed`, the
        // create-on-swap fields — describe an action rather than a value that can have moved.
        // #4310: a stored decimal `to` (written before the schema went whole-number) is compared as the whole value the row holds.
        const stateful = applied.filter(c => c.field in current).map(wholeGoal)
        const drift = driftAgainst(stateful, current, undefined, 'to')
        if (drift.length > 0) return { ok: false, reason: 'stale', drift }
      }
    }
    return null
  }
  if (handler.transactional) {
    const drifted = await checkDrift(db)
    if (drifted) return drifted
  }

  if (handler.transactional) {
    try {
      return await db.transaction(async tx => {
        const t = tx as unknown as Db
        const restored = await handler.undo(t, userId, record.targetId, (record.beforeState ?? {}) as Record<string, unknown>)
        if (!restored.ok) throw new UndoRolledBack(restored)
        // Conditional, so two undos racing each other cannot both restore.
        const marked = await t.update(s.coachChanges).set({ undoneAt: new Date() })
          .where(and(eq(s.coachChanges.id, changeId), eq(s.coachChanges.userId, userId), isNull(s.coachChanges.undoneAt)))
          .returning({ id: s.coachChanges.id })
        if (marked.length !== 1) throw new UndoRolledBack(undoRefused('alreadyUndone', 'Already undone'))
        return { ok: true as const, changeId, summary: `Undid: ${record.summary}${restored.note ? `. ${restored.note}` : ''}` }
      })
    } catch (err) {
      if (err instanceof UndoRolledBack) return err.outcome
      if (err instanceof StaleLiftPreference) return { ok: false, reason: 'stale', drift: err.drift }
      // #4082: gave up waiting for the lift-write lock, or was the victim of a deadlock. The undo is one
      // transaction, so nothing of it was written; the same request can be sent again.
      if (isLockWaitTimeout(err)) {
        reportServerError(err, { userId, url: '/api/coach/apply/undo' })
        return { ok: false, reason: 'busy' }
      }
      throw err
    }
  }

  // #4082 review: the other domains apply under a per-user, per-domain lock (`withDomainLock`) and undo
  // took none, so a double-tapped undo restored twice and an undo racing a new apply read a state the
  // apply was about to change. Undo now takes the SAME lock its apply takes, re-reads the record and checks
  // the target under it: the second undo waits, finds the change already undone and is refused cleanly.
  // One transaction around the restore and the mark, so a failure anywhere leaves both unwritten; the wait
  // is bounded and is answered as `busy`, reported once.
  try {
    // #4435: the person's row before the domain lock and the domain's rows, as its apply takes it.
    return await db.transaction(async outer => {
      if (!await lockAccountRow(outer as unknown as Db, userId)) return { ok: false as const, reason: 'not_found' as const }
      return await withDomainLock<UndoOutcome>(outer as unknown as Db, userId, undoLockKey(record.domain as CoachPatchDomain, record.targetId), async t => {
        const [fresh] = await t.select({ undoneAt: s.coachChanges.undoneAt }).from(s.coachChanges)
          .where(and(eq(s.coachChanges.id, changeId), eq(s.coachChanges.userId, userId))).limit(1)
        if (!fresh) return { ok: false, reason: 'not_found' }
        if (fresh.undoneAt) return undoRefused('alreadyUndone', 'Already undone')
        await handler.lockForUndo?.(t, userId, record.targetId)
        const drifted = await checkDrift(t)
        if (drifted) return drifted
        const restored = await handler.undo(t, userId, record.targetId, (record.beforeState ?? {}) as Record<string, unknown>)
        // Thrown, not returned, so anything the handler wrote before refusing rolls back with it (#4620 review).
        if (!restored.ok) throw new UndoRolledBack(restored)
        const marked = await t.update(s.coachChanges).set({ undoneAt: new Date() })
          .where(and(eq(s.coachChanges.id, changeId), eq(s.coachChanges.userId, userId), isNull(s.coachChanges.undoneAt)))
          .returning({ id: s.coachChanges.id })
        // Cannot happen under the lock; if it ever does, the restore rolls back with it.
        if (marked.length !== 1) throw new UndoRolledBack(undoRefused('alreadyUndone', 'Already undone'))
        return { ok: true, changeId, summary: `Undid: ${record.summary}${restored.note ? `. ${restored.note}` : ''}` }
      })
    })
  } catch (err) {
    if (err instanceof UndoRolledBack) return err.outcome
    if (isLockWaitTimeout(err)) {
      reportServerError(err, { userId, url: '/api/coach/apply/undo' })
      return { ok: false, reason: 'busy' }
    }
    throw err
  }
}

/** The lock key a domain's APPLY takes (`withDomainLock` in `domains/`), so its undo can take the same. */
function undoLockKey(domain: CoachPatchDomain, targetId: string | null): string {
  switch (domain) {
    case 'session_exercise': return `session_exercise:${targetId}`
    case 'injury': return `injury_resolve:${targetId}`
    default: return domain // nutrition_targets, user_goals, program_phase, early_deload
  }
}
