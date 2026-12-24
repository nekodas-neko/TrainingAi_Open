import { and, eq, isNotNull, isNull, sql, inArray } from 'drizzle-orm'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { hasVisibleCharacter, BLANK_EXERCISE_NAME_MESSAGE } from '@trainingai/shared/validation/visible-name'
import { exerciseEquipmentList, exerciseMuscleList, EXERCISE_TAG_MESSAGE } from '@trainingai/shared/validation/exercise-tags'
import { recommendExerciseRole } from '@trainingai/shared/workout/exercise-role'
import { isLighterRole } from '@trainingai/shared/ai-periodization/role-plausibility'
import type { ExerciseRole } from '@trainingai/shared/types/program'
import * as s from '@/lib/data/postgres/schema'
import { progressionStyleIdsOwned } from '@/lib/data/postgres/slices/programs'
import { voidSessionPrescription } from '@/lib/data/postgres/slices/periodization'
import { normalizeMuscle } from '@trainingai/shared/muscles'
import { FIELD_LABEL, type PatchChange } from '../patch'
import type { Consequence, DomainHandler, Db, HandlerApplyResult, PreviewResult, UndoRefused } from './types'
import { driftAgainst } from './types'
import { withBoundedLockWait, withDomainLock } from '../lock-wait'
import { lockProgramRow, lockProgramOfSession } from '@/lib/data/postgres/program-row-lock'
import { undoRefused } from './types'

export interface TargetRow {
  id: string
  sessionId: string
  exerciseName: string
  exerciseId: string | null
  styleId: string | null
  position: number
  muscleGroups: string[]
  exerciseRole: ExerciseRole
  sessionName: string
  programId: string
  phaseMode: 'manual' | 'automatic' | 'ai_dynamic'
  /** The program's Accessory phase has a primary style, which an accessory uses over its own. */
  accessoryPhaseStyled: boolean
  /** Set once a Coach removal landed. Only a read that asked for removed rows (`includeRemoved`) can return it set. */
  deletedAt: Date | null
}

/** Under `ai_dynamic` the stored AI plan replaces the exercise's style whenever it drives the bar,
 *  and the rules fallback is the only reader left, so a style change has nothing to act on (#3895). */
const STYLE_UNUSED_UNDER_AI = 'The progression style is not used while the AI plan is on'

/** Whether an exercise's own progression style can reach the bar. `automatic` lets the phase's style
 *  override it for primary and secondary lifts (`resolveStyleForExercise`); an accessory keeps its
 *  own style only when the Accessory phase has none. */
function styleCanApply(row: TargetRow): boolean {
  if (row.phaseMode === 'ai_dynamic') return false
  if (row.phaseMode === 'automatic') return row.exerciseRole === 'accessory' && !row.accessoryPhaseStyled
  return true
}

/** The target left this account between its read and its write (#4601). Rolls the apply back. */
class TargetGone extends Error {}

/** A program only enters the pull delta when its `updated_at` moves, and the delta is what carries
 *  a session-exercise change to another device (the client replaces a changed program's children
 *  wholesale). Every write here that is not a `saveProgram` has to move it itself. */
async function bumpProgramOfSession(db: Db, userId: string, sessionId: string): Promise<void> {
  // #4621: the program's owner is in the write. A bump that touches no program means the session left this
  // account since it was read, and the caller rolls the apply or undo back.
  const bumped = await db.update(s.programs).set({ updatedAt: new Date() })
    .where(and(
      eq(s.programs.userId, userId),
      sql`${s.programs.id} = (SELECT program_id FROM program_sessions WHERE id = ${sessionId})`,
    ))
    .returning({ id: s.programs.id })
  if (bumped.length === 0) throw new TargetGone()
}

/** The live positions of a session's exercises, in order. */
async function livePositions(db: Db, sessionId: string): Promise<number[]> {
  const rows = await db.select({ position: s.sessionExercises.position }).from(s.sessionExercises)
    .where(and(eq(s.sessionExercises.sessionId, sessionId), isNull(s.sessionExercises.deletedAt)))
  return rows.map(r => r.position).sort((a, b) => a - b)
}

/** A `to` that names a slot the session does not have: not a whole number, or outside the live range. */
function positionOutOfRange(to: unknown, live: number[]): boolean {
  if (typeof to !== 'number' || !Number.isInteger(to) || live.length === 0) return true
  return to < live[0] || to > live[live.length - 1]
}

const POSITION_RANGE_MESSAGE = 'That position is outside this session'

/** One position write with the owner in it (#4621). A write that touches no row means the row left this
 *  account after the session's rows were read: it throws, and the surrounding transaction rolls the move back. */
async function writePosition(db: Db, userId: string, id: string, set: { position: number; updatedAt?: Date }): Promise<void> {
  const written = await db.update(s.sessionExercises).set(set)
    .where(and(eq(s.sessionExercises.id, id), ownedByUser(userId)))
    .returning({ id: s.sessionExercises.id })
  if (written.length === 0) throw new TargetGone()
}

/**
 * Moves one exercise to `to`, shifting the live exercises between its old and new slot by one so the
 * order stays whole. Caller holds the program row lock (#4093).
 *
 * `session_exercises_session_id_position_live` is non-deferrable, so a bulk `position = position + 1`
 * can collide mid-statement depending on row order. Two steps avoid that: every row that will move
 * (the mover included) is first parked at `-position - 1`, which is negative, distinct per row and
 * never a live position; then each row is written to its final slot. The final slots are the slots
 * the parked rows vacated, so no write meets an occupied one. A free `to` is a single write.
 */
async function moveWithinSession(db: Db, userId: string, sessionId: string, id: string, from: number, to: number): Promise<void> {
  const now = new Date()
  if (from === to) return
  const live = await db.select({ id: s.sessionExercises.id, position: s.sessionExercises.position })
    .from(s.sessionExercises)
    .where(and(eq(s.sessionExercises.sessionId, sessionId), isNull(s.sessionExercises.deletedAt)))
  if (!live.some(r => r.position === to && r.id !== id)) {
    await writePosition(db, userId, id, { position: to, updatedAt: now })
    return
  }
  const delta = to < from ? 1 : -1
  const shifted = live.filter(r => r.id !== id && (to < from ? r.position >= to && r.position < from : r.position > from && r.position <= to))
  const moving = [{ id, position: from }, ...shifted]
  for (const r of moving) {
    await writePosition(db, userId, r.id, { position: -r.position - 1 })
  }
  for (const r of moving) {
    await writePosition(db, userId, r.id, { position: r.id === id ? to : r.position + delta, updatedAt: now })
  }
}

/** Opens slot `at` for a row about to be placed there: live rows at or after it move up by one, by the same
 *  park-then-write order as `moveWithinSession`. Nothing happens when the slot is free. */
async function makeRoomAt(db: Db, userId: string, sessionId: string, at: number): Promise<void> {
  const live = await db.select({ id: s.sessionExercises.id, position: s.sessionExercises.position })
    .from(s.sessionExercises)
    .where(and(eq(s.sessionExercises.sessionId, sessionId), isNull(s.sessionExercises.deletedAt)))
  if (!live.some(r => r.position === at)) return
  const moving = live.filter(r => r.position >= at)
  for (const r of moving) {
    await writePosition(db, userId, r.id, { position: -r.position - 1 })
  }
  for (const r of moving) {
    await writePosition(db, userId, r.id, { position: r.position + 1, updatedAt: new Date() })
  }
}

/** Ownership by join: `session_exercises` has no `user_id`, and the id comes from the client.
 *  Also the Coach context's check (`lib/coach/context.ts`), so the two cannot disagree on what is yours. */
/** The owner in the write itself (#4601): `session_exercises` has no `user_id`, so the program's owner is
 *  proved by EXISTS. The reads before each write already prove it; this makes the write safe on its own. */
const ownedByUser = (userId: string) => sql`EXISTS (SELECT 1 FROM program_sessions ps JOIN programs p ON p.id = ps.program_id
  WHERE ps.id = session_exercises.session_id AND p.user_id = ${userId})`

/** #5122: neither the row's session nor its program is deleted. An Undo writes nothing into one that is. */
const inLiveSession = sql`EXISTS (SELECT 1 FROM program_sessions ps JOIN programs p ON p.id = ps.program_id
  WHERE ps.id = session_exercises.session_id AND ps.deleted_at IS NULL AND p.deleted_at IS NULL)`

/** #5141: an apply writes only a live slot of this person's, so a delete landing after its read is not written over. */
const liveSlot = (userId: string, id: string) =>
  and(eq(s.sessionExercises.id, id), isNull(s.sessionExercises.deletedAt), ownedByUser(userId), inLiveSession)

export async function loadTarget(db: Db, userId: string, id: string, opts: { includeRemoved?: boolean } = {}): Promise<TargetRow | null> {
  const [row] = await db
    .select({
      id: s.sessionExercises.id,
      sessionId: s.sessionExercises.sessionId,
      exerciseName: s.sessionExercises.exerciseName,
      exerciseId: s.sessionExercises.exerciseId,
      styleId: s.sessionExercises.styleId,
      position: s.sessionExercises.position,
      muscleGroups: s.sessionExercises.muscleGroups,
      exerciseRole: s.sessionExercises.exerciseRole,
      sessionName: s.programSessions.name,
      deletedAt: s.sessionExercises.deletedAt,
      programId: s.programs.id,
      phaseMode: s.programs.phaseMode,
      accessoryPhaseStyled: sql<boolean>`EXISTS (SELECT 1 FROM program_phases pp
        WHERE pp.phase_set_id = ${s.programs.phaseSetId} AND pp.phase_type = 'accessory' AND pp.primary_style_id IS NOT NULL)`,
    })
    .from(s.sessionExercises)
    .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
    .innerJoin(s.programs, eq(s.programSessions.programId, s.programs.id))
    .where(and(
      eq(s.sessionExercises.id, id),
      eq(s.programs.userId, userId),
      isNull(s.programs.deletedAt),
      // #4411: a removal is a tombstone on this row; only the preview of a removal asks for it.
      ...(opts.includeRemoved ? [] : [isNull(s.sessionExercises.deletedAt)]),
      isNull(s.programSessions.deletedAt),
    ))
    .limit(1)
  return (row as TargetRow) ?? null
}

async function muscleDelta(
  db: Db,
  currentMuscles: string[],
  replacementName: string | null,
  /** Muscles proposed for an exercise that does not exist yet — the only case where the coverage
   *  delta cannot be read from the catalogue, and is still known rather than guessed. */
  proposedMuscles?: string[],
) {
  const current = new Set(currentMuscles.map(normalizeMuscle))
  if (!replacementName) return { dropped: [...current], added: [] as string[] }

  const [replacement] = await db
    .select({ muscles: s.exerciseLibrary.muscles })
    .from(s.exerciseLibrary)
    .where(eq(s.exerciseLibrary.name, replacementName))
    .limit(1)
  // Unknown replacement and nothing proposed: say nothing rather than guess. A wrong coverage claim
  // is worse than a missing one, and apply rejects an unknown exercise anyway.
  if (!replacement && !proposedMuscles?.length) return { dropped: [] as string[], added: [] as string[] }

  const next = new Set(
    replacement
      ? (replacement.muscles as { muscle: string }[] | null ?? []).map(m => normalizeMuscle(m.muscle))
      : proposedMuscles!.map(normalizeMuscle),
  )
  return {
    dropped: [...current].filter(m => !next.has(m)),
    added: [...next].filter(m => !current.has(m)),
  }
}

/**
 * The row as the patch's fields name it. `removed` is false for a live row. The swap's `newExerciseMuscles`
 * and `newExerciseEquipment` describe a library entry the swap may have created; once the slot holds the
 * swapped-to lift, the library's entry for it is what they are compared with (#4411). A proposal that is
 * the same list as the library's, in any spacing, reads as the proposal itself.
 */
async function withCreatedLift(db: Db, patch: { changes: PatchChange[] }, row: TargetRow): Promise<Record<string, unknown>> {
  const base: Record<string, unknown> = { ...row, removed: false }
  const swap = patch.changes.find(c => c.field === 'exerciseName')
  const wantsMuscles = patch.changes.find(c => c.field === 'newExerciseMuscles')
  const wantsEquipment = patch.changes.find(c => c.field === 'newExerciseEquipment')
  if (!swap || row.exerciseName !== swap.to || (!wantsMuscles && !wantsEquipment)) return base
  const [entry] = await db
    .select({ muscles: s.exerciseLibrary.muscles, equipment: s.exerciseLibrary.equipment })
    .from(s.exerciseLibrary)
    .where(eq(s.exerciseLibrary.name, swap.to as string))
    .limit(1)
  if (!entry) return base
  const sameList = (stored: string[], proposed: string) => {
    const want = splitList(proposed)
    return stored.length === want.length && stored.every((v, i) => v === want[i])
  }
  const storedMuscles = ((entry.muscles as { muscle: string }[] | null) ?? []).map(m => m.muscle)
  const storedEquipment = entry.equipment ?? []
  if (wantsMuscles) base.newExerciseMuscles = sameList(storedMuscles, wantsMuscles.to as string) ? wantsMuscles.to : storedMuscles.join(', ')
  if (wantsEquipment) base.newExerciseEquipment = sameList(storedEquipment, wantsEquipment.to as string) ? wantsEquipment.to : storedEquipment.join(', ')
  return base
}

function formatList(items: string[]): string {
  if (items.length === 1) return items[0]
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** `"Hamstrings, Lower back"` → main-role assignments. Split on commas only; a muscle name can
 *  contain a space ("Lower back") and splitting on those would shred it into two bogus groups. */
function parseMuscleList(raw: string): { muscle: string; role: 'main' }[] {
  return splitList(raw).map(muscle => ({ muscle, role: 'main' as const }))
}

/** A comma-separated list the model wrote, as its trimmed, non-empty items. */
function splitList(raw: string): string[] {
  return raw.split(',').map(v => v.trim()).filter(Boolean)
}

/**
 * Create the catalogue entry a swap names but the library does not have.
 *
 * Only reachable when the patch carries `newExerciseMuscles`, so it can never fire from a plain
 * swap whose `to` was a typo — that still refuses with "is not in the exercise library".
 *
 * **Admin-gated, matching `POST /api/exercises` exactly.** `exercise_library` is a single shared
 * catalogue keyed by a unique name, so a row one person adds is a row everybody sees; that is why
 * the existing route gates it, and Coach must not become the way around a policy it did not set.
 * Widening it to all users is an owner decision, not a side effect of adding a widget.
 */
export async function createMissingExercise(
  db: Db,
  userId: string,
  name: string,
  accepted: PatchChange[],
): Promise<{ id: string; muscles: { muscle: string }[] } | { error: string }> {
  const musclesChange = accepted.find(c => c.field === 'newExerciseMuscles')
  if (!musclesChange) return { error: `"${name}" is not in the exercise library` }

  const [user] = await db
    .select({ isAdmin: s.users.isAdmin })
    .from(s.users)
    .where(eq(s.users.id, userId))
    .limit(1)
  if (!user?.isAdmin) {
    return { error: `Adding "${name}" to the shared exercise library needs an admin account` }
  }

  const rawMuscles = parseMuscleList(musclesChange.to as string)
  if (rawMuscles.length === 0) return { error: `No muscles given for "${name}"` }
  // #4903: the model wrote these lists, and they are stored on the shared catalogue and printed into
  // the program prompt, so they meet the same label rules as the routes that write the same columns.
  const musclesParsed = exerciseMuscleList.safeParse(rawMuscles)
  if (!musclesParsed.success) return { error: `${EXERCISE_TAG_MESSAGE} (muscles for "${name}")` }
  const muscles = musclesParsed.data as { muscle: string; role: 'main' }[]

  const equipmentChange = accepted.find(c => c.field === 'newExerciseEquipment')
  const equipmentParsed = exerciseEquipmentList.safeParse(
    equipmentChange ? splitList(equipmentChange.to as string) : [],
  )
  if (!equipmentParsed.success) return { error: `${EXERCISE_TAG_MESSAGE} (equipment for "${name}")` }
  const equipment = equipmentParsed.data

  // #4076: the caller read the library, found no `name`, and inserts here. A second apply landing in
  // between (an admin's double tap) used to fail this insert on the unique name as a raw 500. The
  // loser now takes the row the first one made, which is what a swap to that name should land on.
  // The insert waits on the other apply's uncommitted row, so it runs in its own small transaction with
  // the lock wait bounded (lib/coach/lock-wait.ts). It commits on its own, as the bare insert did.
  return db.transaction(async tx => {
    const t = tx as unknown as Db
    return withBoundedLockWait(t, async () => {
      const [created] = await t
        .insert(s.exerciseLibrary)
        .values({ name, muscles, equipment, createdBy: userId })
        .onConflictDoNothing({ target: s.exerciseLibrary.name })
        .returning({ id: s.exerciseLibrary.id })
      if (created) return { id: created.id, muscles }

      const [won] = await t
        .select({ id: s.exerciseLibrary.id, muscles: s.exerciseLibrary.muscles, mergedInto: s.exerciseLibrary.mergedInto })
        .from(s.exerciseLibrary)
        .where(eq(s.exerciseLibrary.name, name))
        .limit(1)
      if (!won || won.mergedInto) return { error: `"${name}" has been merged into another exercise` }
      return { id: won.id, muscles: (won.muscles as { muscle: string }[] | null) ?? [] }
    })
  })
}

/**
 * #5144: the slot was deleted: it is not there at all, or it is this person's and it, its session or its program
 * is tombstoned. A slot in another account's program is not gone.
 */
async function slotGone(db: Db, userId: string, id: string): Promise<boolean> {
  return isSlotGone((await slotStates(db, [id])).get(id), userId)
}

type SlotState = { owner: string; slot: Date | null; session: Date | null; program: Date | null }

async function slotStates(db: Db, ids: string[]): Promise<Map<string, SlotState>> {
  const rows = await db
    .select({ id: s.sessionExercises.id, owner: s.programs.userId, slot: s.sessionExercises.deletedAt, session: s.programSessions.deletedAt, program: s.programs.deletedAt })
    .from(s.sessionExercises)
    .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
    .innerJoin(s.programs, eq(s.programSessions.programId, s.programs.id))
    .where(inArray(s.sessionExercises.id, ids))
  return new Map(rows.map(r => [r.id, r as SlotState]))
}

function isSlotGone(row: SlotState | undefined, userId: string): boolean {
  if (!row) return true
  return row.owner === userId && (row.slot != null || row.session != null || row.program != null)
}

export const sessionExerciseHandler: DomainHandler = {
  targetGone: slotGone,
  async undoGone(db, userId, changes) {
    const states = await slotStates(db, changes.map(c => c.targetId))
    const out = new Map<string, UndoRefused>()
    for (const c of changes) {
      const row = states.get(c.targetId)
      // A removal tombstones its own slot, which its Undo lifts: it is stuck only once that tombstone is
      // gone, or the session or program around it is.
      if (c.beforeState.removed) {
        if (!row) out.set(c.id, removalOverwritten())
        else if (row.owner === userId && row.slot != null && (row.session != null || row.program != null)) out.set(c.id, removalTargetGone())
      } else if (isSlotGone(row, userId)) out.set(c.id, { ok: false, reason: 'not_found' })
    }
    return out
  },
  async currentState(db, userId, targetId) {
    const row = await loadTarget(db, userId, targetId)
    return row ? (row as unknown as Record<string, unknown>) : null
  },

  async preview(db, userId, patch): Promise<PreviewResult> {
    if (!patch.targetId) return { consequences: [], drift: [], target: null }
    // #4411: a removal's row is a tombstone afterwards, so "does this removal hold?" has to find it. Only a
    // patch that carries a removal asks for removed rows; any other change to a removed row is still "not found".
    const removing = patch.changes.some(c => c.field === 'removed')
    const found = await loadTarget(db, userId, patch.targetId, { includeRemoved: removing })
    if (!found) return { consequences: [], drift: [], target: null }
    if (found.deletedAt) {
      return {
        consequences: [],
        drift: driftAgainst(patch.changes, { ...found, removed: true } as unknown as Record<string, unknown>),
        target: { id: found.id, label: `${promptSafeLine(found.exerciseName)} in ${promptSafeLine(found.sessionName)}` },
      }
    }
    const row = found

    // #4411: `removed` is compared too (a live row reads `false`); what a swap to a lift the library lacked
    // created is read back from the library, since the slot's own row does not carry it.
    const drift = driftAgainst(patch.changes, await withCreatedLift(db, patch, row))

    const consequences: Consequence[] = []
    const swap = patch.changes.find(c => c.field === 'exerciseName')
    const removal = patch.changes.find(c => c.field === 'removed')

    // Q-403. The owner did not know this was a PROGRAM edit rather than a change for today, and
    // said so plainly: "You dont want to be changing excercises during a program or you will lose
    // progress for it". The card is where that has to be said — a prompt instruction is advisory
    // and the model already ignores one of them 3 times out of 3, whereas this is rendered from the
    // patch itself and cannot be forgotten. Named first so it is read before the detail below.
    if (swap || removal) {
      consequences.push({
        kind: 'warn',
        text: `Changes the ${promptSafeLine(row.sessionName)} session itself, so it applies every ${promptSafeLine(row.sessionName)} day from now on — not just today. Progression history on ${promptSafeLine(row.exerciseName)} stops advancing. For a one-off change today, use the swap inside the workout instead.`,
      })
    }

    // A swap to a name the catalogue does not have creates it — say so before it happens, and say
    // what it will be recorded as training, because those muscles go on to drive deload weighting,
    // muscle recovery and volume ACWR.
    const newMuscles = patch.changes.find(c => c.field === 'newExerciseMuscles')
    const proposedMuscles = newMuscles
      ? splitList(newMuscles.to as string)
      : undefined
    const moveChange = patch.changes.find(c => c.field === 'position')
    if (moveChange && positionOutOfRange(moveChange.to, await livePositions(db, row.sessionId))) {
      return { consequences, drift, target: { id: row.id, label: `${promptSafeLine(row.exerciseName)} in ${promptSafeLine(row.sessionName)}` }, refusal: POSITION_RANGE_MESSAGE }
    }
    // #4129: a swap to a name with nothing visible in it would put a nameless lift in the plan.
    if (swap && !hasVisibleCharacter(String(swap.to ?? ''))) {
      return { consequences, drift, target: { id: row.id, label: `${promptSafeLine(row.exerciseName)} in ${promptSafeLine(row.sessionName)}` }, refusal: BLANK_EXERCISE_NAME_MESSAGE }
    }
    if (swap) {
      const [existing] = await db
        .select({
          id: s.exerciseLibrary.id,
          muscles: s.exerciseLibrary.muscles,
          equipment: s.exerciseLibrary.equipment,
        })
        .from(s.exerciseLibrary)
        .where(eq(s.exerciseLibrary.name, swap.to as string))
        .limit(1)

      if (!existing && proposedMuscles?.length) {
        consequences.push({
          kind: 'info',
          text: `Adds "${swap.to}" to the exercise library, recorded as training ${formatList(proposedMuscles)}`,
        })
      }

      // **The role stays with the slot (#2215), and the card says so either way.** The role is the
      // slot's place in the programme and selects the progression style, so it decides the
      // prescribed sets and percentages. Q-405 made a swap recompute it from the catalogue, after an
      // inherited `secondary` loaded a Jefferson Curl at 80%; the owner then met the reverse — on a
      // session with no Primary by design, the recommender PROMOTED the incoming exercise to primary
      // without being asked. A role change is now its own, asked-for edit. What Q-405 guarded against
      // survives as a warning when the incoming movement looks lighter than the slot it inherits.
      consequences.push({
        kind: 'info',
        text: `Role unchanged (${row.exerciseRole}) — the prescribed sets and percentages stay this slot's`,
      })
      const recommended = existing
        ? recommendExerciseRole({
            muscles: (existing.muscles as { muscle: string }[] | null) ?? [],
            equipment: existing.equipment ?? [],
          })
        : null
      if (recommended ? isLighterRole(recommended, row.exerciseRole) : row.exerciseRole !== 'accessory') {
        consequences.push({
          kind: 'warn',
          text: recommended
            ? `"${swap.to}" is usually trained as ${recommended === 'accessory' ? 'an accessory' : `a ${recommended}`}, and will be loaded as this slot's ${row.exerciseRole} — if that is too heavy for it, change its role in the program editor afterwards`
            : `Nothing is known about "${swap.to}" yet, and it will be loaded as this slot's ${row.exerciseRole} — if it should be lighter, change its role in the program editor afterwards`,
        })
      }
    }

    if (swap || removal) {
      const delta = await muscleDelta(db, row.muscleGroups, swap ? (swap.to as string) : null, proposedMuscles)
      if (delta.dropped.length > 0) {
        consequences.push({ kind: 'warn', text: `Stops training ${formatList(delta.dropped)} in this session` })
      }
      if (delta.added.length > 0) {
        consequences.push({ kind: 'good', text: `Adds ${formatList(delta.added)}` })
      }

      const [pr] = await db
        .select({ estimated1rm: s.personalRecords.estimated1rm })
        .from(s.personalRecords)
        .where(and(eq(s.personalRecords.userId, userId), eq(s.personalRecords.exerciseName, row.exerciseName)))
        .limit(1)
      if (pr) {
        consequences.push({
          kind: 'info',
          text: `Your ${Math.round(pr.estimated1rm)} kg ${promptSafeLine(row.exerciseName)} record is kept, but stops progressing`,
        })
      }
    }

    // Only claim an effect the change has (#3895). A style change under the AI plan has none, and
    // apply refuses it; under `automatic` the phase's style wins for primary and secondary lifts.
    const styleChange = patch.changes.find(c => c.field === 'styleId')
    if (styleChange && row.phaseMode === 'ai_dynamic') {
      consequences.push({ kind: 'warn', text: `${STYLE_UNUSED_UNDER_AI}, so this change cannot be applied` })
    } else if (styleChange && !styleCanApply(row)) {
      consequences.push({
        kind: 'warn',
        text: row.exerciseRole === 'accessory'
          ? 'The Accessory phase\'s progression style is used for this accessory, so its own style has no effect while phases run automatically'
          : `The phase's progression style is used for this ${row.exerciseRole} lift, so its own style has no effect while phases run automatically`,
      })
    }
    const hasEffect = !!(swap || removal)
      || patch.changes.some(c => c.field === 'position')
      || (!!styleChange && styleCanApply(row))
    if (hasEffect) {
      consequences.push({
        kind: 'good',
        text: `Takes effect next time you train ${promptSafeLine(row.sessionName)} — no logged history changes`,
      })
    }
    // The stored AI plan is voided by the apply and again by an undo; an undo puts the exercise back,
    // not the old plan (#3895 review). Said before the tap, in the words the lifter will see.
    if (hasEffect && row.phaseMode === 'ai_dynamic') {
      consequences.push({
        kind: 'info',
        text: 'Your plan for this session will be rebuilt. Undo puts the exercise back, and the plan is rebuilt again',
      })
    }

    return { consequences, drift, target: { id: row.id, label: `${promptSafeLine(row.exerciseName)} in ${promptSafeLine(row.sessionName)}` } }
  },

  async apply(db, userId, patch, accepted) {
    if (!patch.targetId) return { ok: false, reason: 'invalid', detail: 'No exercise selected' }
    const targetId = patch.targetId
    // #4082: read, stale check and write under one lock per user and target, so a double tap (two swaps of
    // one slot) is refused as stale instead of both writing and both recording the same "before". The swap's
    // library insert nests as a savepoint and keeps its own bounded wait.
    try {
    return await withDomainLock<HandlerApplyResult>(db, userId, `session_exercise:${targetId}`, async t => {
      const row = await loadTarget(t, userId, targetId)
      if (!row) return { ok: false, reason: 'not_found' }
      // #4096: the program row first, before any exercise row or library row is written, as the editor's save
      // does (it holds the program and then deletes and re-inserts the exercises). Bounded like the domain lock:
      // a miss is the usual `busy`, nothing written.
      //
      // #4162: after the person's own `users` row (a key-share lock) and before the program. A swap that creates a
      // library row inserts a row that names the user (`created_by`), which takes that lock; an account deletion
      // holds the user row first and then wants the person's programs, so holding the program and then wanting the
      // user row made this apply one side of a cycle (40P01). Both now climb user row, then program. No row means
      // the account is gone: nothing to apply to.
      let accountThere = false
      await withBoundedLockWait(t, async () => {
        const { rows } = await t.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR KEY SHARE`)
        accountThere = rows.length > 0
        if (accountThere) await lockProgramRow(t, row.programId)
      })
      if (!accountThere) return { ok: false, reason: 'not_found' }

      // `removed` carries plain booleans so the tool schema stays Gemini-compatible (see patch.ts),
      // which means "remove this" has to be checked here rather than by the type.
      const badRemoval = accepted.find(c => c.field === 'removed' && c.to !== true)
      if (badRemoval) return { ok: false, reason: 'invalid', detail: 'A removal must set `to` to true' }

      const drift = driftAgainst(accepted, row as unknown as Record<string, unknown>, c => c.field === 'removed')
      if (drift.length > 0) return { ok: false, reason: 'stale', drift }

      // `styleId` is written verbatim onto the exercise row, so it must name one of the caller's own
      // progression styles — the same check the program save route makes (RV-32). Checked before the
      // swap below, which can create a library row: a refused change leaves nothing behind.
      const styleChange = accepted.find(c => c.field === 'styleId')
      if (styleChange && row.phaseMode === 'ai_dynamic') {
        return { ok: false, reason: 'invalid', detail: STYLE_UNUSED_UNDER_AI }
      }
      if (styleChange && !(await progressionStyleIdsOwned(t, userId, [styleChange.to as string | null]))) {
        return { ok: false, reason: 'invalid', detail: 'That progression style is not one of yours' }
      }

      // Resolve a swap before writing anything, so a bad name fails the whole apply rather than
      // leaving a half-applied patch behind.
      const swap = accepted.find(c => c.field === 'exerciseName')
      if (swap && !hasVisibleCharacter(String(swap.to ?? ''))) {
        return { ok: false, reason: 'invalid', detail: BLANK_EXERCISE_NAME_MESSAGE }
      }
      let replacement: { id: string; muscles: { muscle: string }[] } | null = null
      // No role is written: the slot keeps its own (#2215 — see `preview`).
      if (swap) {
        const [entry] = await t
          .select({
            id: s.exerciseLibrary.id,
            muscles: s.exerciseLibrary.muscles,
            equipment: s.exerciseLibrary.equipment,
            mergedInto: s.exerciseLibrary.mergedInto,
          })
          .from(s.exerciseLibrary)
          .where(eq(s.exerciseLibrary.name, swap.to as string))
          .limit(1)
        if (!entry) {
          const created = await createMissingExercise(t, userId, swap.to as string, accepted)
          if ('error' in created) return { ok: false, reason: 'invalid', detail: created.error }
          replacement = created
        } else {
          // A merged-away catalogue row is kept only so historical FKs stay valid (migration 165) — it
          // must never become a new selection.
          if (entry.mergedInto) return { ok: false, reason: 'invalid', detail: `"${swap.to}" has been merged into another exercise` }
          replacement = { id: entry.id, muscles: (entry.muscles as { muscle: string }[] | null) ?? [] }
        }
      }

      const moveChange = accepted.find(c => c.field === 'position')
      if (moveChange && !accepted.some(c => c.field === 'removed')
        && positionOutOfRange(moveChange.to, await livePositions(t, row.sessionId))) {
        return { ok: false, reason: 'invalid', detail: POSITION_RANGE_MESSAGE }
      }

      const beforeState = captureBefore(accepted, row)

      if (accepted.some(c => c.field === 'removed')) {
        // LB-66: tombstone, and bump the parent program so the pull delta re-sends the subtree —
        // see `bumpProgramOfSession`. `undo` lifts the tombstone off this same row.
        const removed = await t.update(s.sessionExercises).set({ deletedAt: new Date() })
          .where(liveSlot(userId, row.id))
          .returning({ id: s.sessionExercises.id })
        if (removed.length === 0) throw new TargetGone()
        await bumpProgramOfSession(t, userId, row.sessionId)
      } else {
        const set: Record<string, unknown> = { updatedAt: new Date() }
        for (const c of accepted) {
          if (c.field === 'exerciseName' && replacement) {
            set.exerciseName = c.to
            set.exerciseId = replacement.id
            set.muscleGroups = replacement.muscles.map(m => m.muscle)
          } else if (c.field === 'styleId') set.styleId = c.to
        }
        // The move goes through the shift, which also places the row; the rest of the patch is written here.
        if (moveChange) await moveWithinSession(t, userId, row.sessionId, row.id, row.position, moveChange.to as number)
        const written = await t.update(s.sessionExercises).set(set)
          .where(liveSlot(userId, row.id))
          .returning({ id: s.sessionExercises.id })
        // #4620 review: the row left this account after it was read (or, #5141, was deleted). Throwing rolls back the move above
        // too, so nothing is written and no change is recorded for it.
        if (written.length === 0) throw new TargetGone()
        // #4329 review: a swap, a style change or a reorder reaches other devices only through the program's
        // `updated_at`, as the removal path already moves it.
        await bumpProgramOfSession(t, userId, row.sessionId)
      }

      // #3895: the stored AI plan was made for the session as it was, and keeps driving the bar until
      // it expires. Void it, as the program editor's save does (`clearProgramPrescriptions`), so the
      // next open regenerates against the changed session. Phase and counts are untouched.
      await voidSessionPrescription(t, userId, row.sessionId)

      return { ok: true, summary: summarize(accepted, row), beforeState, targetId: row.id }
  
    })
    } catch (err) {
      if (err instanceof TargetGone) return { ok: false, reason: 'not_found' }
      throw err
    }
  },

  async undo(db, userId, targetId, before) {
    // #4621: a write below that touches no row (the session left this account since it was read) is refused;
    // the caller (`undoCoachChange`) throws the refusal, so what the undo wrote before it rolls back.
    try {
      return await undoSessionExercise(db, userId, targetId, before)
    } catch (err) {
      if (err instanceof TargetGone) return undoRefused('exerciseGone', UNDO_GONE_MESSAGE)
      throw err
    }
  },
}

const UNDO_GONE_MESSAGE = 'This exercise is no longer in your program, so the change cannot be undone'
const removalOverwritten = () => undoRefused('removalOverwritten', 'The program has been edited since, so this removal can no longer be undone')
const removalTargetGone = () => undoRefused('removalTargetGone', 'This exercise is no longer in your program, so the removal cannot be undone')

async function undoSessionExercise(db: Db, userId: string, targetId: string, before: Record<string, unknown>): Promise<Awaited<ReturnType<DomainHandler['undo']>>> {
  {
    if (before.removed) {
      const r = before.removed as Record<string, unknown>
      // LB-66: the removal is a tombstone, so undo lifts it off the SAME row — re-inserting a
      // replacement would strand the original id, and the Coach addresses an exercise by id.
      // Ownership is already settled upstream: `undoCoachChange` loads the change record scoped
      // to the caller before it reaches any handler.
      // #4096: the program row first, as in `apply`.
      await withBoundedLockWait(db, () => lockProgramOfSession(db, r.sessionId as string))
      // The slot may have been taken by a reorder since the removal; make room rather than collide.
      const [tomb] = await db.select({ position: s.sessionExercises.position }).from(s.sessionExercises)
        .where(and(eq(s.sessionExercises.id, targetId), isNotNull(s.sessionExercises.deletedAt)))
      // The program save hard-deletes the rows of a session it replaces, tombstones included. With the
      // tombstone gone the original row, and its history, cannot come back, and a fresh row under a new id
      // would be a different exercise. Refuse instead (#4329).
      if (!tomb) return removalOverwritten()
      await makeRoomAt(db, userId, r.sessionId as string, tomb.position)
      const lifted = await db.update(s.sessionExercises)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(and(eq(s.sessionExercises.id, targetId), isNotNull(s.sessionExercises.deletedAt), ownedByUser(userId), inLiveSession))
        .returning({ id: s.sessionExercises.id })
      // #4620 review: the session left this account after the tombstone was read. Refused, and the caller
      // rolls back the room made above.
      if (lifted.length === 0) return removalTargetGone()
      await bumpProgramOfSession(db, userId, r.sessionId as string)
      await voidSessionPrescription(db, userId, r.sessionId as string)
      return { ok: true }
    }

    // Re-verify ownership on the way back: the row may have been deleted or reassigned since.
    const row = await loadTarget(db, userId, targetId)
    if (!row) return await slotGone(db, userId, targetId) ? { ok: false, reason: 'not_found', targetGone: true } : { ok: false, reason: 'not_found' }
    await withBoundedLockWait(db, () => lockProgramRow(db, row.programId))

    const set: Record<string, unknown> = { updatedAt: new Date() }
    if ('exerciseName' in before) {
      set.exerciseName = before.exerciseName
      set.muscleGroups = before.muscleGroups ?? []
      // `in` rather than a truthiness check: the FK is legitimately null on rows that predate the
      // catalogue link, and null is the value to restore.
      if ('exerciseId' in before) set.exerciseId = before.exerciseId ?? null
      if ('exerciseRole' in before && before.exerciseRole) set.exerciseRole = before.exerciseRole
    }
    if ('styleId' in before) set.styleId = before.styleId
    const restored = await db.update(s.sessionExercises).set(set)
      .where(liveSlot(userId, targetId))
      .returning({ id: s.sessionExercises.id })
    if (restored.length === 0) throw new TargetGone()
    if ('position' in before) await moveWithinSession(db, userId, row.sessionId, targetId, row.position, before.position as number)
    await bumpProgramOfSession(db, userId, row.sessionId)
    // A plan regenerated since the apply was made for the changed session, so it goes too.
    await voidSessionPrescription(db, userId, row.sessionId)
    return { ok: true }
  }
}

/** Only the fields being written, so undo restores exactly what changed and nothing else. */
function captureBefore(accepted: PatchChange[], target: TargetRow): Record<string, unknown> {
  const before: Record<string, unknown> = {}
  for (const c of accepted) {
    if (c.field === 'exerciseName') {
      before.exerciseName = target.exerciseName
      before.muscleGroups = target.muscleGroups
      // The FK, not just the display name. A swap writes all three; an undo that restored only the
      // name left the row reading "Barbell Romanian Deadlift" while `exercise_id` still pointed at
      // the replacement — observed 2026-08-09, and invisible to anything that reads the name.
      before.exerciseId = target.exerciseId
      // Captured though a swap no longer writes the role (#2215): restoring an unchanged value is a
      // no-op, and an undo that ever has to put a role back still can.
      before.exerciseRole = target.exerciseRole
    } else if (c.field === 'styleId') before.styleId = target.styleId
    else if (c.field === 'position') before.position = target.position
    else if (c.field === 'removed') {
      before.removed = {
        sessionId: target.sessionId,
        exerciseName: target.exerciseName,
        exerciseId: target.exerciseId,
        styleId: target.styleId,
        position: target.position,
        muscleGroups: target.muscleGroups,
        exerciseRole: target.exerciseRole,
      }
    }
  }
  return before
}

function summarize(accepted: PatchChange[], target: TargetRow): string {
  const swap = accepted.find(c => c.field === 'exerciseName')
  const exercise = promptSafeLine(target.exerciseName), session = promptSafeLine(target.sessionName)
  if (swap) return `Swapped ${exercise} → ${promptSafeLine(String(swap.to))} in ${session}`
  if (accepted.some(c => c.field === 'removed')) return `Removed ${exercise} from ${session}`
  return `Updated ${exercise} in ${session} (${accepted.map(c => FIELD_LABEL[c.field]).join(', ')})`
}
