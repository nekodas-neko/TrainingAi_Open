import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { and, eq, isNull, inArray } from 'drizzle-orm'
import * as s from '@/lib/data/postgres/schema'
import { phaseSetIdOwned, updateProgramPhaseSettings, autoRecalibrateCycleAnchor, countSessionsSinceStart } from '@/lib/data/postgres/slices/programs'
import { FIELD_LABEL, type CoachPatch } from '../patch'
import type { Consequence, DomainHandler, Db, HandlerApplyResult, PreviewResult, UndoCandidate, UndoRefused } from './types'
import { driftAgainst, DELETED_PROGRAM_UNDO, undoRefused } from './types'
import { drawnForAnotherProgram } from './drawn-program'
import { withBoundedLockWait, withDomainLock } from '../lock-wait'
import { lockLiveProgramRow } from '@/lib/data/postgres/program-row-lock'
import { activeProgramIdSql } from '@/lib/data/postgres/slices/active-program'

/** #5301: said instead of a change to sessions per cycle on an automatic program, which it does not move. */
export const AUTOMATIC_CYCLE_REFUSAL =
  'Sessions per cycle does nothing on an automatic program. Each session moves through the phases on its own count of workouts.'

/** Whether the patch sets sessions per cycle on a program that is automatic once it is applied (#5301). */
function setsCycleOfAutomatic(changes: CoachPatch['changes'], state: PhaseState): boolean {
  const mode = changes.find(c => c.field === 'phaseMode')?.to ?? state.phaseMode
  return mode === 'automatic' && changes.some(c => c.field === 'sessionsPerCycle')
}

/** Whether the program is AI-planned once the patch is applied, the only kind a block length is read for (#5365). */
function blockLengthInUse(changes: CoachPatch['changes'], state: PhaseState): boolean {
  return (changes.find(c => c.field === 'phaseMode')?.to ?? state.phaseMode) === 'ai_dynamic'
}

/** Key in `beforeState` holding the anchor this change wrote; never a column. */
const ANCHOR_AFTER = '_anchorAfter'

/**
 * The periodisation model behind a program — the only tier-3 domain.
 *
 * What makes it tier 3 is not that it writes more rows. It is that **one of its effects removes
 * something**: `sessionsPerCycle` and the phase set together decide which phase you are in, so
 * changing either can move you backwards through a block you have already earned. Every other
 * domain either sets a number you can set back, or edits one row you can see.
 */

interface PhaseState {
  programId: string
  programName: string
  phaseSetId: string | null
  sessionsPerCycle: number | null
  /** #5365: the chosen block length. Not a patch field: a new phase set replaces it, and undo puts it back. */
  blockWeeks: number | null
  phaseMode: string
  /** The cycle anchor the app's own writer sets (#4308). Not a patch field; kept for undo. */
  startedAt: string | null
  cycleAnchorAt: string | null
  /** Sessions since the anchor (`countSessionsSinceStart`). Read by the preview of a program that is not automatic. */
  loggedSessions: number
  exerciseCount: number
}

/**
 * This person's active program, or with `programId` that one, active or not (#5164): a change already made is
 * compared with, and undone on, the program it was made to.
 */
async function loadState(db: Db, userId: string, programId?: string): Promise<PhaseState | null> {
  const [program] = await db
    .select({
      id: s.programs.id,
      name: s.programs.name,
      phaseSetId: s.programs.phaseSetId,
      sessionsPerCycle: s.programs.sessionsPerCycle,
      blockWeeks: s.programs.blockWeeks,
      phaseMode: s.programs.phaseMode,
      startedAt: s.programs.startedAt,
      cycleAnchorAt: s.programs.cycleAnchorAt,
    })
    .from(s.programs)
    .where(and(
      eq(s.programs.userId, userId), isNull(s.programs.deletedAt),
      eq(s.programs.id, programId ?? activeProgramIdSql(userId)),
    ))
    .limit(1)
  if (!program) return null

  // #4308: the app's count (anchor-bounded, no deleted or early-deload rows), so the preview quotes the
  // cycle the program screens show.
  const loggedSessions = await countSessionsSinceStart(db, userId, program.id)

  const exercises = await db
    .select({ id: s.sessionExercises.id })
    .from(s.sessionExercises)
    .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
    .where(and(
      eq(s.programSessions.programId, program.id),
      isNull(s.sessionExercises.deletedAt),
      isNull(s.programSessions.deletedAt),
    ))

  return {
    programId: program.id,
    programName: promptSafeLine(program.name),
    phaseSetId: program.phaseSetId,
    sessionsPerCycle: program.sessionsPerCycle,
    blockWeeks: program.blockWeeks,
    phaseMode: program.phaseMode,
    startedAt: program.startedAt ?? null,
    cycleAnchorAt: program.cycleAnchorAt ? program.cycleAnchorAt.toISOString() : null,
    loggedSessions: Number(loggedSessions ?? 0),
    exerciseCount: exercises.length,
  }
}

async function phaseSetName(db: Db, userId: string, id: string | null): Promise<string> {
  if (!id) return 'none'
  const [row] = await db
    .select({ name: s.phaseSets.name })
    .from(s.phaseSets)
    .where(and(eq(s.phaseSets.id, id), eq(s.phaseSets.userId, userId)))
    .limit(1)
  return row?.name ? promptSafeLine(row.name) : 'unknown'
}

/**
 * #5156: the changes whose program is no longer a live one of this person's, which both program Undos refuse.
 * Also the early deload's.
 */
export async function deletedProgramUndos(db: Db, userId: string, changes: UndoCandidate[]): Promise<Map<string, UndoRefused>> {
  const rows = await db.select({ id: s.programs.id }).from(s.programs)
    .where(and(inArray(s.programs.id, changes.map(c => c.targetId)), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
  const live = new Set(rows.map(r => r.id))
  return new Map(changes.filter(c => !live.has(c.targetId)).map(c => [c.id, undoRefused('programDeleted', DELETED_PROGRAM_UNDO)]))
}

export const programPhaseHandler: DomainHandler = {
  async currentState(db, userId, targetId) {
    const state = await loadState(db, userId, targetId)
    return state ? (state as unknown as Record<string, unknown>) : null
  },

  async preview(db, userId, patch): Promise<PreviewResult> {
    const state = await loadState(db, userId)
    // #5149: a program the card was not drawn for is not its target, the same as a deleted one.
    if (!state || await drawnForAnotherProgram(db, userId, patch, state.programId)) return { consequences: [], drift: [], target: null }

    const drift = driftAgainst(patch.changes, state as unknown as Record<string, unknown>)
    if (setsCycleOfAutomatic(patch.changes, state)) {
      // Drawn as a warning too: the native card shows consequences and never the refusal. With other rows
      // switched on, the sentence says which one to switch off.
      const text = patch.changes.length > 1
        ? `${AUTOMATIC_CYCLE_REFUSAL} Switch off ${FIELD_LABEL.sessionsPerCycle} to apply the rest.`
        : AUTOMATIC_CYCLE_REFUSAL
      return {
        consequences: [{ kind: 'warn', text }],
        drift,
        target: { id: state.programId, label: state.programName },
        refusal: text,
      }
    }
    const consequences: Consequence[] = []

    const cycleChange = patch.changes.find(c => c.field === 'sessionsPerCycle')
    const setChange = patch.changes.find(c => c.field === 'phaseSetId')

    // #5196: an automatic program's position is each session's own count against the phases, so a new
    // phase set has no cycle to report here.
    if ((cycleChange || setChange) && state.phaseMode !== 'automatic') {
      // The destructive one, and the reason this is tier 3. Cycles completed are derived from
      // logged sessions ÷ sessionsPerCycle, so moving either input moves where you are in the
      // block — potentially backwards, past work you have already done.
      const before = state.sessionsPerCycle ?? 1
      const after = Number(cycleChange?.to ?? before) || 1
      const cyclesBefore = Math.floor(state.loggedSessions / before)
      const cyclesAfter = Math.floor(state.loggedSessions / after)
      if (cyclesAfter < cyclesBefore) {
        consequences.push({
          kind: 'warn',
          text: `Moves you back from cycle ${cyclesBefore + 1} to cycle ${cyclesAfter + 1} — you lose ${cyclesBefore - cyclesAfter} cycle${cyclesBefore - cyclesAfter === 1 ? '' : 's'} of progress toward your next deload`,
        })
      } else if (cyclesAfter > cyclesBefore) {
        consequences.push({
          kind: 'info',
          text: `Moves you forward from cycle ${cyclesBefore + 1} to cycle ${cyclesAfter + 1}`,
        })
      }
    }

    if (setChange) {
      const from = await phaseSetName(db, userId, setChange.from as string | null)
      const to = await phaseSetName(db, userId, setChange.to as string | null)
      consequences.push({ kind: 'info', text: `Periodisation model ${from} → ${to}` })
      if (state.blockWeeks != null && blockLengthInUse(patch.changes, state)) {
        consequences.push({ kind: 'info', text: `Replaces your ${state.blockWeeks}-week block length with that model’s own phases` })
      }
    }

    if (state.exerciseCount > 0) {
      consequences.push({
        kind: 'warn',
        text: `Re-prescribes every exercise in ${state.programName} — ${state.exerciseCount} in total`,
      })
    }

    consequences.push({ kind: 'good', text: 'Logged history and personal records are untouched' })

    return {
      consequences,
      drift,
      target: { id: state.programId, label: state.programName },
    }
  },

  async apply(db, userId, patch, accepted) {
    // #4082: read, stale check and write under one lock per user and domain (see `withDomainLock`), so a
    // double tap is refused as stale instead of writing twice with the same "before".
    return withDomainLock<HandlerApplyResult>(db, userId, 'program_phase', async t => {
      const seen = await loadState(t, userId)
      if (!seen) return { ok: false, reason: 'not_found' }
      if (await drawnForAnotherProgram(t, userId, patch, seen.programId)) return { ok: false, reason: 'not_found' }
      // #5141: deleted since that read is not found, not a change recorded against a tombstone.
      if (!await withBoundedLockWait(t, () => lockLiveProgramRow(t, userId, seen.programId))) return { ok: false, reason: 'not_found' }
      // Read again under the row lock: an edit that landed while waiting for it is judged, not overwritten.
      const state = await loadState(t, userId)
      if (state?.programId !== seen.programId) return { ok: false, reason: 'not_found' }

      const drift = driftAgainst(accepted, state as unknown as Record<string, unknown>)
      if (drift.length > 0) return { ok: false, reason: 'stale', drift }
      if (setsCycleOfAutomatic(accepted, state)) return { ok: false, reason: 'invalid', detail: AUTOMATIC_CYCLE_REFUSAL }

      // `phaseSetId` is written verbatim onto the program, so it must name one of the caller's own
      // phase sets — the same check the program save route makes (Q-129).
      const setChange = accepted.find(c => c.field === 'phaseSetId')
      if (setChange && !(await phaseSetIdOwned(t, userId, setChange.to as string | null))) {
        return { ok: false, reason: 'invalid', detail: 'That periodisation model is not one of yours' }
      }

      const beforeState: Record<string, unknown> = {}
      for (const c of accepted) beforeState[c.field] = (state as unknown as Record<string, unknown>)[c.field] ?? null

      const replacesLength = !!setChange && state.blockWeeks != null && blockLengthInUse(accepted, state)
      if (replacesLength) beforeState.blockWeeks = state.blockWeeks

      // Through the app's own writer, so entering `automatic` anchors the cycle exactly as the program
      // screen does. Scoped by user inside it, like every write on this table.
      const modeChange = accepted.find(c => c.field === 'phaseMode')
      const cycleChange = accepted.find(c => c.field === 'sessionsPerCycle')
      const mode = (modeChange ? modeChange.to : state.phaseMode) as 'manual' | 'automatic' | 'ai_dynamic'
      await updateProgramPhaseSettings(t, state.programId, userId, {
        phaseMode: mode,
        ...(cycleChange ? { sessionsPerCycle: cycleChange.to as number | null } : {}),
        ...(setChange ? { phaseSetId: setChange.to as string | null } : {}),
        // #5365: a chosen block length comes before the phase set, so a new set would otherwise do nothing.
        ...(replacesLength ? { blockWeeks: null } : {}),
      })
      // The template route's rule: a different phase set on an automatic program changes the block
      // length, so the old anchor puts the person at the wrong point in the new cycle.
      if (mode === 'automatic' && setChange?.to && state.phaseSetId && setChange.to !== state.phaseSetId) {
        await autoRecalibrateCycleAnchor(t, userId, state.programId)
      }
      // #4308: the writer may also have moved the anchor. Undo puts back what it was, but only while
      // the anchor is still the one this change wrote (`ANCHOR_AFTER`): a later program save that
      // re-anchored is newer than this change and must not be reverted by it.
      const after = await loadState(t, userId)
      if (after && (after.startedAt !== state.startedAt || after.cycleAnchorAt !== state.cycleAnchorAt)) {
        beforeState.startedAt = state.startedAt
        beforeState.cycleAnchorAt = state.cycleAnchorAt
        beforeState[ANCHOR_AFTER] = { startedAt: after.startedAt, cycleAnchorAt: after.cycleAnchorAt }
      }

      return {
        ok: true,
        summary: `Changed ${accepted.map(c => FIELD_LABEL[c.field]).join(', ')} on ${state.programName}`,
        beforeState,
        targetId: state.programId,
      }
    })
  },

  undoGone: deletedProgramUndos,

  async undo(db, userId, targetId, before) {
    // #4145: a program deleted since the change has nothing to put back. Refused, like the early-deload undo.
    const [live] = await db.select({ id: s.programs.id }).from(s.programs)
      .where(and(eq(s.programs.id, targetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt))).limit(1)
    if (!live) return undoRefused('programDeleted', DELETED_PROGRAM_UNDO)
    const { [ANCHOR_AFTER]: anchorAfter, ...fields } = before as Record<string, unknown>
    if (anchorAfter && typeof anchorAfter === 'object') {
      const wrote = anchorAfter as { startedAt: string | null; cycleAnchorAt: string | null }
      const now = await loadState(db, userId, targetId)
      const sameInstant = (a: string | null, b: string | null) =>
        a == null || b == null ? a === b : new Date(a).getTime() === new Date(b).getTime()
      if (!now
        || !sameInstant(now.startedAt, wrote.startedAt) || !sameInstant(now.cycleAnchorAt, wrote.cycleAnchorAt)) {
        delete fields.startedAt
        delete fields.cycleAnchorAt
      }
    }
    // #5365: a block length chosen since the change is newer than the one it replaced.
    if (fields.blockWeeks != null && (await loadState(db, userId, targetId))?.blockWeeks != null) delete fields.blockWeeks
    const set: Record<string, unknown> = {}
    for (const [field, value] of Object.entries(fields)) {
      // `cycleAnchorAt` is stored in `beforeState` as an ISO string; the column wants a Date.
      set[field] = field === 'cycleAnchorAt' && typeof value === 'string' ? new Date(value) : value
    }
    if (Object.keys(set).length === 0) return { ok: true }
    // #5099: putting a setting back is a new version of the program, so an editor open on the old one is refused.
    if ('phaseMode' in set || 'phaseSetId' in set || 'sessionsPerCycle' in set) set.updatedAt = new Date()
    await db.update(s.programs).set(set)
      .where(and(eq(s.programs.id, targetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
    return { ok: true }
  },
}
