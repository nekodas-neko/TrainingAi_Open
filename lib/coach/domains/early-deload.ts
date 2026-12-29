import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { and, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm'
import * as s from '@/lib/data/postgres/schema'
import { notEmptiedWorkoutSql } from '@/lib/data/postgres/emptied-workout'
import { aestMidnight, DEFAULT_TZ, toAestDay } from '@trainingai/shared/date-utils'
import { countSessionsSinceStart } from '@/lib/data/postgres/slices/programs'
import { readProgramPhaseNow } from '@trainingai/shared/workout/program-phase-now'
import { DELETED_PROGRAM_UNDO, undoRefused } from './types'
import { deletedProgramUndos } from './program-phase'
import { drawnForAnotherProgram } from './drawn-program'
import type { Consequence, DomainHandler, Db, HandlerApplyResult, PreviewResult } from './types'
import { earlyDeloadApplies, isEarlyDeloadWeek, EARLY_DELOAD_MANUAL_REFUSAL } from '@trainingai/shared/phase-engine'
import { withBoundedLockWait, withDomainLock } from '../lock-wait'
import { lockLiveProgramRow } from '@/lib/data/postgres/program-row-lock'
import { activeProgramIdSql } from '@/lib/data/postgres/slices/active-program'

/**
 * Starting (or cancelling) a deload week ahead of schedule.
 *
 * **Why this is a write domain and not a `handOff`.** The obvious wiring was a link to the
 * `EarlyDeloadCard` on `/session-select` — but that card renders only when
 * `readiness.earlyDeloadRecommended` is already true, which is precisely when the user would NOT
 * need to ask. Handing off to a screen whose control may not be there is the dead end the
 * `HandoffSchema` comment warns about.
 *
 * **Why the model does not supply the date.** The only sensible start is *today*, and today is a
 * timezone question the model has no business answering (CLAUDE.md's standing rule). So the field
 * is the boolean `deloadNow` and the server stamps the date — the model proposes, code applies.
 *
 * **Why tier 2 rather than tier 3.** It is undoable and the app itself confirms the same action in
 * a single tap on the home card. Demanding a hold-to-confirm here would make Coach heavier than the
 * button it is standing in for. `program_phase` stays tier 3 because that one can move you
 * backwards through a block; this one only moves the deload forward in time.
 */

interface DeloadState {
  programId: string
  programName: string
  phaseMode: string
  earlyDeloadWeekStart: string | null
  sessionsPerCycle: number | null
  phaseSetId: string | null
  sessionsThisCycle: number
  /** Sessions logged today — the rows `confirmEarlyDeload` flags, and the ones undo must restore. */
  todaySessionIds: string[]
  /** #5206: of those, the ones whose exercises were all deleted: flagged like the rest, never counted. */
  todayEmptiedIds: string[]
  deloadNow: boolean
}

// `today` and `timezone` travel together: a local day string means nothing without the zone it was
// computed in, and splitting them is how a Brisbane midnight ends up bounding another user's day
// (LA-19).
function dayBounds(today: string, timezone: string): { start: Date; end: Date } {
  const [y, m, d] = today.split('-').map(Number)
  return { start: aestMidnight(y, m, d, timezone), end: aestMidnight(y, m, d + 1, timezone) }
}

// With `programId`, that program rather than the active one (#5164), as in `program-phase`.
async function loadState(db: Db, userId: string, today: string, timezone: string, programId?: string): Promise<DeloadState | null> {
  const [program] = await db
    .select({
      id: s.programs.id,
      name: s.programs.name,
      phaseMode: s.programs.phaseMode,
      earlyDeloadWeekStart: s.programs.earlyDeloadWeekStart,
      sessionsPerCycle: s.programs.sessionsPerCycle,
      phaseSetId: s.programs.phaseSetId,
    })
    .from(s.programs)
    .where(and(
      eq(s.programs.userId, userId), isNull(s.programs.deletedAt),
      eq(s.programs.id, programId ?? activeProgramIdSql(userId)),
    ))
    .limit(1)
  if (!program) return null

  const { start, end } = dayBounds(today, timezone)
  const todayRows = await db
    .select({ id: s.workoutSessions.id, holds: sql<boolean>`${sql.raw(notEmptiedWorkoutSql())}` })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      gte(s.workoutSessions.startedAt, start),
      lt(s.workoutSessions.startedAt, end),
      isNull(s.workoutSessions.deletedAt),
    ))

  return {
    programId: program.id,
    programName: promptSafeLine(program.name),
    phaseMode: program.phaseMode,
    earlyDeloadWeekStart: program.earlyDeloadWeekStart ?? null,
    sessionsPerCycle: program.sessionsPerCycle,
    phaseSetId: program.phaseSetId,
    sessionsThisCycle: await countSessionsSinceStart(db, userId, program.id),
    todaySessionIds: todayRows.map(r => r.id),
    todayEmptiedIds: todayRows.filter(r => !r.holds).map(r => r.id),
    deloadNow: program.earlyDeloadWeekStart != null,
  }
}

/**
 * #5170: of these workouts, the ones whose mark another of this person's programs could have set, so
 * ending or undoing the deload on `programId` leaves it. A week that only covers a workout's day is not
 * enough: a mark is set by starting a week (every workout of that day), or by logging a workout during an
 * automatic program's week. An AI-planned program marks nothing at logging (`log-exercise-core`).
 */
async function markedByAnotherDeload(db: Db, userId: string, programId: string, sessionIds: string[]): Promise<Set<string>> {
  const others = (await db.select({ id: s.programs.id, start: s.programs.earlyDeloadWeekStart, phaseMode: s.programs.phaseMode }).from(s.programs)
    .where(and(
      eq(s.programs.userId, userId), ne(s.programs.id, programId), isNull(s.programs.deletedAt),
      isNotNull(s.programs.earlyDeloadWeekStart),
    )))
    .filter(p => earlyDeloadApplies(p.phaseMode))
  if (others.length === 0 || sessionIds.length === 0) return new Set()
  const [user] = await db.select({ timezone: s.users.timezone }).from(s.users).where(eq(s.users.id, userId)).limit(1)
  const workouts = await db.select({ id: s.workoutSessions.id, startedAt: s.workoutSessions.startedAt, programId: s.programSessions.programId })
    .from(s.workoutSessions)
    .leftJoin(s.programSessions, eq(s.programSessions.id, s.workoutSessions.programSessionId))
    .where(and(eq(s.workoutSessions.userId, userId), inArray(s.workoutSessions.id, sessionIds)))
  return new Set(workouts
    .filter(w => {
      const day = toAestDay(w.startedAt, user?.timezone ?? DEFAULT_TZ)
      return others.some(p => p.start === day
        || (p.phaseMode === 'automatic' && p.id === w.programId && isEarlyDeloadWeek({ earlyDeloadWeekStart: p.start ?? undefined }, day)))
    })
    .map(w => w.id))
}

/**
 * #5184: of these workouts, the deload-phase ones already marked that no other week accounts for. They were
 * marked by the logging that #5186 changed, so Undo of the start must leave them marked.
 */
async function markedBeforeStart(db: Db, userId: string, programId: string, sessionIds: string[]): Promise<string[]> {
  if (sessionIds.length === 0) return []
  const rows = await db.select({ id: s.workoutSessions.id }).from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId), inArray(s.workoutSessions.id, sessionIds),
      eq(s.workoutSessions.phaseType, 'deload'), eq(s.workoutSessions.isEarlyDeload, true),
    ))
  const ids = rows.map(r => r.id)
  const other = await markedByAnotherDeload(db, userId, programId, ids)
  return ids.filter(id => !other.has(id))
}

/** #5184: the workouts an Undo of a start leaves marked. A record with no list was written before #5186,
 *  when every deload-phase workout was marked as it was logged. */
async function keptByUndo(db: Db, userId: string, keepMarked: unknown, sessionIds: string[]): Promise<Set<string>> {
  if (Array.isArray(keepMarked)) return new Set(keepMarked as string[])
  if (sessionIds.length === 0) return new Set()
  const rows = await db.select({ id: s.workoutSessions.id }).from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId), inArray(s.workoutSessions.id, sessionIds),
      eq(s.workoutSessions.phaseType, 'deload'),
    ))
  return new Set(rows.map(r => r.id))
}

const UNDO_NOT_APPLICABLE_NOTE = 'The program is now run by hand, so the deload week was not put back.'

export function earlyDeloadHandler(today: string, timezone: string): DomainHandler {
  return {
    async currentState(db, userId, targetId) {
      const state = await loadState(db, userId, today, timezone, targetId)
      return state ? { deloadNow: state.deloadNow } : null
    },

    async preview(db, userId, patch): Promise<PreviewResult> {
      const state = await loadState(db, userId, today, timezone)
      // #5149: a program the card was not drawn for is not its target, the same as a deleted one.
      if (!state || await drawnForAnotherProgram(db, userId, patch, state.programId)) return { consequences: [], drift: [], target: null }

      const change = patch.changes.find(c => c.field === 'deloadNow')
      const consequences: Consequence[] = []
      const drift = change && Boolean(change.from) !== state.deloadNow
        ? [{
            changeId: change.id,
            field: 'deloadNow',
            expected: String(change.from),
            actual: String(state.deloadNow),
          }]
        : []

      // A manual program has no deload to apply (#4114): decline in plain words, offer no Apply.
      // Cancelling stays allowed so a leftover week from before this rule can be cleared.
      if (change?.to === true && !earlyDeloadApplies(state.phaseMode)) {
        return { consequences, drift, target: { id: state.programId, label: state.programName }, refusal: EARLY_DELOAD_MANUAL_REFUSAL }
      }

      if (change?.to === true) {
        // Measured, not described. Sessions per cycle is the denominator the phase engine uses;
        // how far in the user already is says exactly how early this is.
        // An automatic program's cycle is each of its sessions once (#5196), the count its screens show.
        let per = state.sessionsPerCycle ?? 0
        let counted = state.sessionsThisCycle
        if (state.phaseMode === 'automatic' && state.phaseSetId) {
          const repo = await (await import('@/lib/data')).getRepository()
          const program = await repo.getActiveProgram(userId)
          const now = program ? await readProgramPhaseNow(repo, userId, program, timezone) : null
          if (now) ({ sessionsPerCycle: per, sessionsCounted: counted } = now)
        }
        if (per > 0) {
          const into = counted % per
          const remaining = per - into
          consequences.push({
            kind: 'info',
            text: `You are ${into} of ${per} sessions into this cycle — the deload starts ${remaining} session${remaining === 1 ? '' : 's'} early`,
          })
        }
        const n = state.todaySessionIds.length - state.todayEmptiedIds.length
        if (n > 0) {
          // The real cost, and the one nobody expects: flagged sessions are excluded from every
          // cycle count in `slices/programs.ts`, so today's work stops advancing the block.
          consequences.push({
            kind: 'warn',
            text: `${n} session${n === 1 ? '' : 's'} logged today stop${n === 1 ? 's' : ''} counting toward your cycle`,
          })
        }
        consequences.push({ kind: 'good', text: 'Logged history and personal records are untouched' })
      } else if (change?.to === false) {
        consequences.push({ kind: 'info', text: 'Ends the deload week — normal prescriptions resume' })
        const held = await markedByAnotherDeload(db, userId, state.programId, state.todaySessionIds)
        const counted = state.todaySessionIds.filter(id => !held.has(id) && !state.todayEmptiedIds.includes(id)).length
        if (counted > 0) {
          consequences.push({
            kind: 'good',
            text: `${counted} session${counted === 1 ? '' : 's'} logged today count toward your cycle again`,
          })
        }
      }

      return { consequences, drift, target: { id: state.programId, label: state.programName } }
    },

    async apply(db, userId, patch, accepted) {
      // #4082: read, stale check and write under one lock per user and domain (see `withDomainLock`): a double
      // tap used to pass the `from` check twice and write twice with the same "before".
      return withDomainLock<HandlerApplyResult>(db, userId, 'early_deload', async t => {
        const seen = await loadState(t, userId, today, timezone)
        if (!seen) return { ok: false, reason: 'not_found' }
        if (await drawnForAnotherProgram(t, userId, patch, seen.programId)) return { ok: false, reason: 'not_found' }
        // #5141: deleted since that read is not found, not a change recorded against a tombstone.
        if (!await withBoundedLockWait(t, () => lockLiveProgramRow(t, userId, seen.programId))) return { ok: false, reason: 'not_found' }
        // Read again under the row lock: an edit that landed while waiting for it is judged, not overwritten.
        const state = await loadState(t, userId, today, timezone)
        if (state?.programId !== seen.programId) return { ok: false, reason: 'not_found' }

        const change = accepted.find(c => c.field === 'deloadNow')
        if (!change) return { ok: false, reason: 'invalid', detail: 'Nothing to change' }
        if (Boolean(change.from) !== state.deloadNow) {
          return {
            ok: false,
            reason: 'stale',
            drift: [{
              changeId: change.id,
              field: 'deloadNow',
              expected: String(change.from),
              actual: String(state.deloadNow),
            }],
          }
        }
        if (change.to === state.deloadNow) {
          return { ok: false, reason: 'invalid', detail: 'That is already the case' }
        }

        const starting = change.to === true
        // Server-side, not only the card's wording: a direct apply on a manual program writes nothing.
        if (starting && !earlyDeloadApplies(state.phaseMode)) {
          return { ok: false, reason: 'invalid', detail: EARLY_DELOAD_MANUAL_REFUSAL }
        }
        let keepMarked: string[] = []
        await t.transaction(async tx => {
          if (starting) keepMarked = await markedBeforeStart(tx as unknown as Db, userId, state.programId, state.todaySessionIds)
          await tx.update(s.programs)
            .set({ earlyDeloadWeekStart: starting ? today : null })
            .where(and(eq(s.programs.id, state.programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
          // #5181: ending leaves a mark another program's deload set. The record below keeps every id:
          // Undo puts this week back, and marks them all as `main` always has.
          const held = starting ? new Set<string>() : await markedByAnotherDeload(tx as unknown as Db, userId, state.programId, state.todaySessionIds)
          const write = state.todaySessionIds.filter(id => !held.has(id))
          if (write.length > 0) {
            await tx.update(s.workoutSessions)
              .set({ isEarlyDeload: starting })
              .where(and(
                eq(s.workoutSessions.userId, userId),
                inArray(s.workoutSessions.id, write),
              ))
          }
        })

        return {
          ok: true,
          summary: starting
            ? `Started a deload week on ${state.programName}`
            : `Cancelled the deload week on ${state.programName}`,
          beforeState: {
            earlyDeloadWeekStart: state.earlyDeloadWeekStart,
            sessionIds: state.todaySessionIds,
            wasFlagged: !starting,
            ...(starting ? { keepMarked } : {}),
          },
          targetId: state.programId,
        }
    
      })
    },

    undoGone: deletedProgramUndos,

    async undo(db, userId, targetId, before) {
      // #4145: a program deleted since the change has nothing to put back. Refused, like the phase undo.
      const [live] = await db.select({ id: s.programs.id }).from(s.programs)
        .where(and(eq(s.programs.id, targetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt))).limit(1)
      if (!live) return undoRefused('programDeleted', DELETED_PROGRAM_UNDO)
      const sessionIds = Array.isArray(before.sessionIds) ? (before.sessionIds as string[]) : []
      const wasFlagged = before.wasFlagged === true
      // Undoing a CANCEL puts the week back. If the program was switched to manual since, a week would
      // be written that the program ignores and the Coach could not start itself: restore nothing, the
      // week stays cleared, and say so.
      if (before.earlyDeloadWeekStart != null) {
        const [program] = await db.select({ phaseMode: s.programs.phaseMode }).from(s.programs)
          .where(and(eq(s.programs.id, targetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt))).limit(1)
        if (program && !earlyDeloadApplies(program.phaseMode)) {
          return { ok: true, note: UNDO_NOT_APPLICABLE_NOTE }
        }
      }
      await db.transaction(async tx => {
        await tx.update(s.programs)
          .set({ earlyDeloadWeekStart: (before.earlyDeloadWeekStart as string | null) ?? null })
          .where(and(eq(s.programs.id, targetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
        const held = wasFlagged ? new Set<string>() : await markedByAnotherDeload(tx as unknown as Db, userId, targetId, sessionIds)
        if (!wasFlagged) for (const id of await keptByUndo(tx as unknown as Db, userId, before.keepMarked, sessionIds)) held.add(id)
        const marked = sessionIds.filter(id => !held.has(id))
        if (marked.length > 0) {
          await tx.update(s.workoutSessions)
            .set({ isEarlyDeload: wasFlagged })
            .where(and(
              eq(s.workoutSessions.userId, userId),
              inArray(s.workoutSessions.id, marked),
              isNull(s.workoutSessions.deletedAt), // #5122: a workout deleted since is left as it is
            ))
        }
      })
      return { ok: true }
    },
  }
}
