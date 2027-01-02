import { randomUUID } from 'crypto'
import { earlyDeloadApplies, EarlyDeloadNotAvailableError } from '@trainingai/shared/phase-engine'
import { NotFoundError, ProgramChangedError, UserFacingError } from '@trainingai/shared/errors'
import { eq, and, inArray, gt, gte, lt, asc, desc, sql, isNull, isNotNull, ne } from 'drizzle-orm'
import type { getDb } from '../client'
import * as s from '../schema'
import type {
  Program, ProgramSession, SessionExercise, Schedule, ScheduleDay,
  ProgressionStyle, StyleSet,
} from '@trainingai/shared/types'
import type { ProgramPhase, ProgramPhaseType, PhaseSetWithPhases, ExerciseRole } from '@trainingai/shared/types/program'
import { aestMidnight, toAestDateStr, todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { buildOwnedPhaseSetName } from '@trainingai/shared/phase-set-naming'
import { isUuid } from '@trainingai/shared/validation/uuid'
import { UNCLASSIFIED_EXERCISE_ROLE } from '@trainingai/shared/workout/exercise-role'
import { programSessionFor } from '@trainingai/shared/workout/session-identity'
import { NO_PROGRAM_PHASE } from '@trainingai/shared/workout/no-program'
import { withProgramWriteLock, voidProgramPrescriptionsIn, busyProgramWrite } from './periodization'
import { isLockWaitTimeout } from '@/lib/api/route-errors'
import { lockAccountRowForReplace } from '@/lib/coach/lock-wait'
import { activeProgramIdSql } from './active-program'
import { notEmptiedWorkoutSql } from '../emptied-workout'

type Db = ReturnType<typeof getDb>

// ── Private helpers ─────────────────────────────────────────────────────────

function rowToPhase(r: typeof s.programPhases.$inferSelect): ProgramPhase {
  return {
    id: r.id,
    phaseSetId: r.phaseSetId!,
    position: r.position,
    name: r.name,
    durationCycles: r.durationCycles,
    phaseType: r.phaseType as ProgramPhaseType,
    primaryStyleId: r.primaryStyleId ?? undefined,
    secondaryStyleId: r.secondaryStyleId ?? undefined,
  }
}

/**
 * "Recalculate cycle position", and the anchor set on entering automatic mode. The same model of a block the
 * screens use (#5196): each session counts its own workouts, so a block is every session once per phase cycle,
 * and only this program's workouts count. The anchor leaves the newest `count % block` of them after it.
 * #5320: a block started by hand is where the counting begins, so only the workouts since then are counted
 * and the anchor is never before it.
 */
async function cycleAnchorFromHistory(db: Db, userId: string, programId: string, phaseSetId: string | null): Promise<Date> {
  if (!phaseSetId) return new Date()
  const phases = await db.select({ durationCycles: s.programPhases.durationCycles })
    .from(s.programPhases)
    .where(eq(s.programPhases.phaseSetId, phaseSetId))
  const totalCycles = phases.reduce((sum, p) => sum + p.durationCycles, 0)
  const { live, removedIds } = await programSessionsForCount(db, programId)
  const blockLength = live.length * totalCycles
  if (blockLength <= 0) return new Date()
  const [{ startedByHand } = { startedByHand: null }] = await db
    .select({ startedByHand: s.programs.blockStartedAt })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId)))

  const rows = await db
    .select({
      programSessionId: s.workoutSessions.programSessionId,
      sessionName: s.workoutSessions.sessionName,
      startedAt: s.workoutSessions.startedAt,
    })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      eq(s.workoutSessions.isEarlyDeload, false),
      isNull(s.workoutSessions.deletedAt),
      sql.raw(notEmptiedWorkoutSql()),
      sql`${s.workoutSessions.phaseType} IS DISTINCT FROM ${NO_PROGRAM_PHASE}`,
      startedByHand ? gt(s.workoutSessions.startedAt, startedByHand) : undefined,
    ))
    .orderBy(desc(s.workoutSessions.startedAt))
  const own = rows.filter(r => programSessionFor(r, live, removedIds))

  const n = own.length % blockLength
  if (startedByHand && own.length === n) return startedByHand
  if (n === 0) return new Date()
  if (own.length > n) return own[n].startedAt
  return new Date(own[own.length - 1].startedAt.getTime() - 1000)
}

/** A program's sessions as the counts need them: the live ones, and the ids of the removed ones. */
async function programSessionsForCount(db: Db, programId: string): Promise<{ live: { id: string; name: string }[]; removedIds: Set<string> }> {
  const rows = await db
    .select({ id: s.programSessions.id, name: s.programSessions.name, deletedAt: s.programSessions.deletedAt })
    .from(s.programSessions)
    .where(eq(s.programSessions.programId, programId))
  return {
    live: rows.filter(r => r.deletedAt == null),
    removedIds: new Set(rows.filter(r => r.deletedAt != null).map(r => r.id)),
  }
}

// ── Programs ─────────────────────────────────────────────────────────────────

/**
 * The active program, else the oldest. #3793 ⑤: this used to load every program with all its
 * sessions, exercises and schedule days and keep one (3,203 calls, 7% of all statements). The row is
 * now chosen first, by the shared rule (`activeProgramIdSql`, #5194), and only its children are loaded.
 */
export async function getActiveProgram(db: Db, userId: string): Promise<Program | null> {
  const pRows = await db.select().from(s.programs)
    .where(and(eq(s.programs.userId, userId), eq(s.programs.id, activeProgramIdSql(userId))))
  return (await programsWithChildren(db, pRows))[0] ?? null
}

export async function listPrograms(db: Db, userId: string): Promise<Program[]> {
  const pRows = await db.select().from(s.programs)
    .where(and(eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
    .orderBy(asc(s.programs.createdAt))
  return programsWithChildren(db, pRows)
}

/** Program rows → `Program`s with their sessions, exercises and schedule, in the rows' order. */
async function programsWithChildren(db: Db, pRows: (typeof s.programs.$inferSelect)[]): Promise<Program[]> {
  if (!pRows.length) return []

  const programIds = pRows.map(p => p.id)
  const [sRows, schedRows] = await Promise.all([
    db.select().from(s.programSessions)
      .where(and(inArray(s.programSessions.programId, programIds), isNull(s.programSessions.deletedAt)))
      .orderBy(asc(s.programSessions.programId), asc(s.programSessions.position)),
    db.select().from(s.schedules)
      .where(inArray(s.schedules.programId, programIds)),
  ])

  const sessionIds = sRows.map(r => r.id)
  const scheduleIds = schedRows.map(r => r.id)
  const [exRows, dayRows] = await Promise.all([
    sessionIds.length
      ? db.select().from(s.sessionExercises)
          .where(and(inArray(s.sessionExercises.sessionId, sessionIds), isNull(s.sessionExercises.deletedAt)))
          .orderBy(asc(s.sessionExercises.sessionId), asc(s.sessionExercises.position))
      : Promise.resolve([]),
    scheduleIds.length
      ? db.select().from(s.scheduleDays)
          .where(inArray(s.scheduleDays.scheduleId, scheduleIds))
      : Promise.resolve([]),
  ])

  return pRows.map(p => {
    const sessions: ProgramSession[] = sRows
      .filter(r => r.programId === p.id)
      .map(r => ({
        id: r.id, programId: r.programId, name: r.name, position: r.position,
        icon: r.icon ?? undefined,
        timeBudgetMinutes: r.timeBudgetMinutes ?? 60,
        exercises: exRows
          .filter(e => e.sessionId === r.id)
          .map<SessionExercise>(e => ({
            id: e.id, sessionId: e.sessionId, exerciseName: e.exerciseName,
            styleId: e.styleId ?? undefined,
            muscleGroups: e.muscleGroups ?? [],
            position: e.position,
            exerciseRole: (e.exerciseRole as ExerciseRole) ?? UNCLASSIFIED_EXERCISE_ROLE,
            supersetGroup: e.supersetGroup ?? null,
          })),
      }))

    const schedRow = schedRows.find(r => r.programId === p.id)
    let schedule: Schedule | undefined
    if (schedRow) {
      const days = dayRows.filter(d => d.scheduleId === schedRow.id)
      schedule = {
        id: schedRow.id, programId: schedRow.programId,
        type: schedRow.type as 'rotation' | 'weekly',
        restAfterN: schedRow.restAfterN ?? undefined,
        days: days.map<ScheduleDay>(d => ({
          dayOfWeek: d.dayOfWeek, sessionId: d.sessionId ?? undefined,
        })),
        reminderEnabled: schedRow.reminderEnabled,
        reminderTime: schedRow.reminderTime ?? null,
      }
    }

    return {
      id: p.id, userId: p.userId, name: p.name, isActive: p.isActive,
      sessions, schedule,
      createdAt: p.createdAt, updatedAt: p.updatedAt,
      phaseMode: (p.phaseMode as 'manual' | 'automatic' | 'ai_dynamic') ?? 'manual',
      phaseSetId: p.phaseSetId ?? undefined,
      startedAt: p.startedAt ?? undefined,
      sessionsPerCycle: p.sessionsPerCycle ?? undefined,
      earlyDeloadWeekStart: p.earlyDeloadWeekStart ?? undefined,
      totalWeeks: p.totalWeeks ?? undefined,
      blockWeeks: p.blockWeeks ?? undefined,
      trainingGoal: p.trainingGoal ?? 'strength',
      autoApplyPrescriptions: p.autoApplyPrescriptions ?? false,
    }
  })
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * `voidPrescriptions`: the program editor's save. A structural edit must void the program's stored AI
 * plans, and does so in THIS transaction (#4082 review 2), so a save the lock refused as busy neither saved
 * the edit nor left it half done, and one that answered ok has already voided the old plans.
 *
 * An edit of an existing program deletes and re-inserts its replaced sessions, and the cascade deletes
 * those sessions' stored-plan rows (several rows, no stated order); a weekly check-in updates one plan row
 * per lift. So an edit takes the person's lift-write lock first, like the phase movers (#4082 review 2):
 * a wait past the bound, a statement timeout or a deadlock rolls the whole save back as `BusyError` (409).
 * A new program has no plan rows and takes no lift lock; it takes the account row first (#5198), and a wait
 * past the bound for that is the same `BusyError`.
 */
export async function saveProgram(db: Db, userId: string, input: Program, opts: { voidPrescriptions?: boolean; editedFrom?: string } = {}): Promise<Program> {
  // #4329: the write schema makes sessions, exercises and muscle groups optional, so a hand-built body can
  // omit them. Default them here, where the repository reads them, so the route and the repository agree.
  const program: Program = {
    ...input,
    sessions: (input.sessions ?? []).map(sess => ({
      ...sess,
      exercises: (sess.exercises ?? []).map(ex => ({ ...ex, muscleGroups: ex.muscleGroups ?? [] })),
    })),
  }
  const write = async (tx: Tx): Promise<Program> => {
    // #5198: before any row, as the other phase-set saves do: a rename below picks a free phase-set name.
    await lockAccountRowForReplace(tx as never, userId) // #5124, #5172
    const [nameClash] = await tx.select({ id: s.programs.id })
      .from(s.programs)
      .where(and(
        eq(s.programs.userId, userId),
        eq(s.programs.name, program.name),
        isNull(s.programs.deletedAt),
        program.id ? sql`${s.programs.id} != ${program.id}` : undefined,
      ))
    if (nameClash) {
      throw new UserFacingError(`A program named "${program.name}" already exists. Use a different name.`, 409)
    }

    let pRow: typeof s.programs.$inferSelect
    if (program.id) {
      const [r] = await tx.update(s.programs)
        .set({
          name: program.name, isActive: program.isActive, updatedAt: new Date(),
          phaseMode: program.phaseMode ?? 'manual',
          phaseSetId: program.phaseSetId ?? null,
          sessionsPerCycle: program.sessionsPerCycle ?? null,
          totalWeeks: program.totalWeeks ?? null,
          // #5365: left out by a copy of the app that does not know it: kept.
          ...(program.blockWeeks !== undefined ? { blockWeeks: program.blockWeeks } : {}),
          trainingGoal: program.trainingGoal ?? 'strength',
          autoApplyPrescriptions: program.autoApplyPrescriptions ?? false,
          // #5196: coming back to automatic, the anchor from last time is stale. Dropped here, where the
          // mode is first written, so `updateProgramPhaseSettings` works it out again.
          ...(program.phaseMode === 'automatic'
            ? { cycleAnchorAt: sql`CASE WHEN ${s.programs.phaseMode} = 'automatic' THEN ${s.programs.cycleAnchorAt} END` }
            : {}),
        })
        .where(and(eq(s.programs.id, program.id), eq(s.programs.userId, userId), isNull(s.programs.deletedAt),
          // #5099: in the write itself, so of two saves made from one version only the first lands. To the
          // millisecond, which is all the version the client read back carries.
          opts.editedFrom
            ? sql`date_trunc('milliseconds', ${s.programs.updatedAt}) = ${opts.editedFrom}::timestamptz`
            : undefined))
        .returning()
      if (!r && opts.editedFrom) {
        const [live] = await tx.select({ id: s.programs.id }).from(s.programs)
          .where(and(eq(s.programs.id, program.id), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
        if (live) throw new ProgramChangedError()
      }
      // 0 rows means the id is not this user's. It already failed closed — `pRow.id` below throws
      // inside the transaction — but by accident rather than by design, and with an opaque
      // TypeError instead of a reason (Q-129).
      if (!r) throw new NotFoundError('Program')
      pRow = r
    } else {
      const [r] = await tx.insert(s.programs)
        .values({
          userId, name: program.name, isActive: program.isActive, updatedAt: new Date(),
          phaseMode: program.phaseMode ?? 'manual',
          phaseSetId: program.phaseSetId ?? null,
          sessionsPerCycle: program.sessionsPerCycle ?? null,
          totalWeeks: program.totalWeeks ?? null,
          blockWeeks: program.blockWeeks ?? null,
          trainingGoal: program.trainingGoal ?? 'strength',
          autoApplyPrescriptions: program.autoApplyPrescriptions ?? false,
        })
        .returning()
      pRow = r
    }
    const programId = pRow.id

    // #4621: the owner is in each write below. The program above was written under `user_id = userId`, so a
    // child row is proved to be this person's by the program it hangs from, inside the write itself, not by the
    // id lists read a moment earlier.
    const sessionOwned = sql`EXISTS (SELECT 1 FROM programs p WHERE p.id = program_sessions.program_id
      AND p.id = ${programId} AND p.user_id = ${userId})`
    const exerciseOwned = sql`EXISTS (SELECT 1 FROM program_sessions ps JOIN programs p ON p.id = ps.program_id
      WHERE ps.id = session_exercises.session_id AND p.id = ${programId} AND p.user_id = ${userId})`
    const scheduleDayOwned = sql`EXISTS (SELECT 1 FROM schedules sc JOIN programs p ON p.id = sc.program_id
      WHERE sc.id = schedule_days.schedule_id AND p.id = ${programId} AND p.user_id = ${userId})`
    const scheduleOwned = sql`EXISTS (SELECT 1 FROM programs p WHERE p.id = schedules.program_id
      AND p.id = ${programId} AND p.user_id = ${userId})`

    const [ownedPhaseSet] = await tx.select({
      id: s.phaseSets.id, name: s.phaseSets.name, templateBaseName: s.phaseSets.templateBaseName,
    })
      .from(s.phaseSets)
      .where(and(eq(s.phaseSets.ownerProgramId, programId), eq(s.phaseSets.userId, userId)))
    if (ownedPhaseSet?.templateBaseName) {
      const wanted = buildOwnedPhaseSetName(ownedPhaseSet.templateBaseName, program.name)
      if (wanted !== ownedPhaseSet.name) await freePhaseSetNameFromDeletedPrograms(tx, userId, wanted)
      const renamedTo = wanted === ownedPhaseSet.name ? wanted : await freePhaseSetName(tx, userId, wanted, ownedPhaseSet.id)
      if (renamedTo !== ownedPhaseSet.name) {
        await tx.update(s.phaseSets).set({ name: renamedTo }).where(eq(s.phaseSets.id, ownedPhaseSet.id))
      }
    }

    if (program.isActive) {
      // Only the ones that were active get a new version (#5099): a save of one of them made from before
      // this would switch it back on. The condition is in the value, not the WHERE: a program another
      // save is activating still reads as inactive here, and only waiting on its row switches it off.
      await tx.update(s.programs)
        .set({
          isActive: false,
          updatedAt: sql`CASE WHEN ${s.programs.isActive} THEN clock_timestamp() ELSE ${s.programs.updatedAt} END`,
        })
        .where(and(eq(s.programs.userId, userId), isNull(s.programs.deletedAt), sql`${s.programs.id} != ${programId}`))
    }

    // Tombstoned rows are included: they are still this program's, so they must not read as
    // "belongs to another program" below, and a supplied id that names one is a resurrection
    // that has to be hard-deleted before it can be re-inserted under the same primary key.
    const allSessions = await tx.select({
      id: s.programSessions.id,
      position: s.programSessions.position,
      deletedAt: s.programSessions.deletedAt,
    }).from(s.programSessions).where(eq(s.programSessions.programId, programId))
    const oldSessions = allSessions.filter(r => r.deletedAt == null)
    // ON DELETE SET NULL on workout_sessions.session_id means deleting program_sessions
    // below severs the link from already-logged workouts to their session — even ones
    // logged moments before this save. The save UI now round-trips session ids for
    // sessions that already existed, so the recreated row keeps the same id and the
    // link can be restored by identity (see restore loop below). The position-based
    // map is kept only as a fallback for sessions saved before ids were round-tripped.
    let orphanedWorkoutSessions: { id: string; programSessionId: string | null }[] = []
    const oldByPosition = new Map(oldSessions.map(r => [r.position, r.id]))
    const oldIdSet = new Set(oldSessions.map(r => r.id))
    const ownedIdSet = new Set(allSessions.map(r => r.id))
    let savedPeriodizationRows: (typeof s.sessionPeriodization.$inferSelect)[] = []

    // RV-34: `sessions[].id` is the client's, used verbatim as the new row's primary key so a program
    // edit does not sever `workout_sessions.session_id` from already-logged workouts. Unchecked, an
    // id belonging to ANOTHER user's program was a raw `23505` duplicate-key 500 with the failed SQL
    // in `error_events` — failing closed by accident of a constraint rather than by design.
    //
    // The guard has to be "exists under a different program", NOT "not one of this program's rows":
    // `builder-review.tsx` mints a fresh `crypto.randomUUID()` for every session on save, so the
    // stricter reading refuses every save from the workout builder. An id that exists nowhere is an
    // ordinary insert; an id that exists elsewhere is the case that used to 500.
    const suppliedSessionIds = program.sessions.map(sess => sess.id).filter((id): id is string => !!id)
    if (!suppliedSessionIds.every(isUuid)) {
      // Would reach the driver as `22P02` on insert and surface as the same opaque 500.
      throw new UserFacingError('This program contains a malformed session id. Reload and try again.', 400)
    }
    const foreignIds = suppliedSessionIds.filter(id => !ownedIdSet.has(id))
    if (foreignIds.length) {
      const taken = await tx.select({ id: s.programSessions.id })
        .from(s.programSessions)
        .where(inArray(s.programSessions.id, foreignIds))
      if (taken.length) {
        throw new UserFacingError('This program refers to a session that belongs to another program. Reload and try again.', 409)
      }
    }

    // LB-66: there is no delete endpoint for a program session — removing one is expressed as
    // saving the program without it. So the replace-all below is only a real deletion for the ids
    // that do NOT come back; those are tombstoned, and everything else keeps the existing
    // hard-delete + re-insert (which is what round-trips ids and rebuilds positions).
    const suppliedSet = new Set(suppliedSessionIds)
    const removedIds = oldSessions.filter(r => !suppliedSet.has(r.id)).map(r => r.id)
    const replacedIds = allSessions.filter(r => suppliedSet.has(r.id)).map(r => r.id)

    if (removedIds.length) {
      const now = new Date()
      await tx.update(s.sessionExercises).set({ deletedAt: now })
        .where(and(inArray(s.sessionExercises.sessionId, removedIds), isNull(s.sessionExercises.deletedAt), exerciseOwned))
      const tombstoned = await tx.update(s.programSessions).set({ deletedAt: now })
        .where(and(inArray(s.programSessions.id, removedIds), sessionOwned))
        .returning({ id: s.programSessions.id })
      // A session that is no longer this program's wrote nothing: the whole save rolls back (#4621).
      if (tombstoned.length !== removedIds.length) throw new NotFoundError('Program')
      // The FK used to do this: `schedule_days.session_id` is ON DELETE SET NULL, so the hard
      // delete cleared the slot. A tombstone does not fire it, and a schedule day pointing at a
      // session the user removed would still resolve on the workout screen.
      await tx.update(s.scheduleDays).set({ sessionId: null })
        .where(and(inArray(s.scheduleDays.sessionId, removedIds), scheduleDayOwned))
    }
    if (replacedIds.length) {
      // Captured for the rows actually being deleted. Tombstoned sessions are deliberately not in
      // here: nothing fires on them, so their workout links and periodization state survive
      // untouched, which is the point of the tombstone.
      orphanedWorkoutSessions = await tx.select({ programSessionId: s.workoutSessions.programSessionId, id: s.workoutSessions.id })
        .from(s.workoutSessions)
        .where(inArray(s.workoutSessions.programSessionId, replacedIds))
      savedPeriodizationRows = await tx.select()
        .from(s.sessionPeriodization)
        .where(inArray(s.sessionPeriodization.programSessionId, replacedIds))
      await tx.delete(s.sessionExercises).where(and(inArray(s.sessionExercises.sessionId, replacedIds), exerciseOwned))
      const replaced = await tx.delete(s.programSessions)
        .where(and(inArray(s.programSessions.id, replacedIds), sessionOwned))
        .returning({ id: s.programSessions.id })
      if (replaced.length !== replacedIds.length) throw new NotFoundError('Program')
    }

    const sessionsWithIds = program.sessions.map(sess => ({
      sess,
      sessionId: sess.id ?? crypto.randomUUID(),
      exercises: sess.exercises.map(ex => ({ ex, exerciseId: ex.id ?? crypto.randomUUID() })),
    }))

    if (sessionsWithIds.length) {
      await tx.insert(s.programSessions).values(sessionsWithIds.map(({ sess, sessionId }) => ({
        id: sessionId,
        programId, name: sess.name, position: sess.position,
        icon: sess.icon ?? null,
        timeBudgetMinutes: sess.timeBudgetMinutes ?? 60,
      })))
      // RV-168: the catalogue FK, resolved the same way migration 099 backfilled it — exact,
      // case-sensitive match on the library's unique name. Without this every program save wiped
      // `exercise_id` back to NULL, because a save is a delete + re-insert and the insert never
      // carried it; only the Coach swap wrote it, which is why stray rows had it and no others did.
      const libraryNames = [...new Set(
        sessionsWithIds.flatMap(({ exercises }) => exercises.map(({ ex }) => ex.exerciseName)),
      )]
      const libraryIdByName = new Map<string, string>()
      if (libraryNames.length) {
        const libRows = await tx.select({ id: s.exerciseLibrary.id, name: s.exerciseLibrary.name })
          .from(s.exerciseLibrary)
          .where(inArray(s.exerciseLibrary.name, libraryNames))
        for (const r of libRows) libraryIdByName.set(r.name, r.id)
      }
      const exerciseRows = sessionsWithIds.flatMap(({ sessionId, exercises }) =>
        // `exerciseId` destructured here is the ROW's own primary key; `exerciseId:` below is the
        // catalogue FK. Two different things, one name — see the `id:` line.
        exercises.map(({ ex, exerciseId }) => ({
          id: exerciseId,
          sessionId, exerciseName: ex.exerciseName,
          exerciseId: libraryIdByName.get(ex.exerciseName) ?? null,
          styleId: ex.styleId ?? null,
          muscleGroups: ex.muscleGroups.map(mg => mg.toLowerCase()),
          position: ex.position,
          exerciseRole: ex.exerciseRole ?? UNCLASSIFIED_EXERCISE_ROLE,
          supersetGroup: ex.supersetGroup ?? null,
        })))
      if (exerciseRows.length) await tx.insert(s.sessionExercises).values(exerciseRows)
    }

    const savedSessions: ProgramSession[] = sessionsWithIds.map(({ sess, sessionId, exercises }) => ({
      ...sess, id: sessionId, programId,
      exercises: exercises.map(({ ex, exerciseId }) => ({ ...ex, id: exerciseId, sessionId })),
    }))

    // Restore periodization state for sessions that kept their original IDs (round-tripped).
    if (savedPeriodizationRows.length) {
      const incomingSessionIds = new Set(program.sessions.map(s => s.id).filter(Boolean))
      const rowsToRestore = savedPeriodizationRows.filter(r => incomingSessionIds.has(r.programSessionId))
      for (const row of rowsToRestore) {
        await tx.insert(s.sessionPeriodization).values(row).onConflictDoNothing()
      }
    }

    // Re-point workout_sessions at the recreated session, so already-logged workouts
    // stay linked after the delete+recreate above.
    if (orphanedWorkoutSessions.length) {
      const newIdByOldId = new Map<string, string>()
      // Fallback for sessions saved before ids were round-tripped: match by the slot
      // (position) they occupied. Breaks if sessions were reordered/removed, which the
      // identity-based pass below corrects whenever an id is available.
      for (const sess of savedSessions) {
        const oldId = oldByPosition.get(sess.position)
        if (oldId) newIdByOldId.set(oldId, sess.id)
      }
      // Identity-based: a session whose id was round-tripped keeps that same id after
      // recreation, so it maps to itself regardless of any reordering/removal.
      for (const sess of program.sessions) {
        if (sess.id && oldIdSet.has(sess.id)) newIdByOldId.set(sess.id, sess.id)
      }
      for (const ws of orphanedWorkoutSessions) {
        const newId = ws.programSessionId ? newIdByOldId.get(ws.programSessionId) : undefined
        if (newId) {
          const relinked = await tx.update(s.workoutSessions).set({ programSessionId: newId })
            .where(and(eq(s.workoutSessions.id, ws.id), eq(s.workoutSessions.userId, userId)))
            .returning({ id: s.workoutSessions.id })
          if (relinked.length === 0) {
            // #4634 review: a workout hard-deleted since it was read is skipped, as before; one that now
            // belongs to another account is refused, and the save rolls back.
            const [still] = await tx.select({ id: s.workoutSessions.id }).from(s.workoutSessions)
              .where(eq(s.workoutSessions.id, ws.id))
            if (still) throw new NotFoundError('Workout session')
          }
        }
      }
    }

    // Restore session_periodization rows wiped by ON DELETE CASCADE above.
    // Only restore for sessions whose id was preserved (round-tripped); deleted/replaced
    // sessions legitimately lose their periodization state.
    if (savedPeriodizationRows.length) {
      const newSavedIds = new Set(savedSessions.map(s => s.id))
      for (const row of savedPeriodizationRows) {
        if (newSavedIds.has(row.programSessionId)) {
          await tx.insert(s.sessionPeriodization)
            .values(row)
            .onConflictDoNothing()
        }
      }
    }

    const schedulePayload = (program as Program & { schedule?: Schedule | null }).schedule
    if (schedulePayload === null) {
      const [existing] = await tx.select({ id: s.schedules.id }).from(s.schedules).where(eq(s.schedules.programId, programId))
      if (existing) {
        await tx.delete(s.scheduleDays).where(and(eq(s.scheduleDays.scheduleId, existing.id), scheduleDayOwned))
        const gone = await tx.delete(s.schedules)
          .where(and(eq(s.schedules.id, existing.id), eq(s.schedules.programId, programId), scheduleOwned))
          .returning({ id: s.schedules.id })
        if (gone.length === 0) throw new NotFoundError('Schedule')
      }
    } else if (schedulePayload) {
      const [schedRow] = await tx.insert(s.schedules)
        .values({
          ...(schedulePayload.id ? { id: schedulePayload.id } : {}),
          programId, type: schedulePayload.type,
          restAfterN: schedulePayload.restAfterN ?? null,
          reminderEnabled: schedulePayload.reminderEnabled ?? false,
          reminderTime: schedulePayload.reminderTime ?? null,
        })
        .onConflictDoUpdate({
          target: s.schedules.programId,
          set: {
            type: sql`EXCLUDED.type`,
            restAfterN: sql`EXCLUDED.rest_after_n`,
            reminderEnabled: sql`EXCLUDED.reminder_enabled`,
            reminderTime: sql`EXCLUDED.reminder_time`,
          },
        })
        .returning()
      const scheduleId = schedRow.id
      const savedSessionIds = new Set(savedSessions.map(sess => sess.id))
      await tx.delete(s.scheduleDays).where(and(eq(s.scheduleDays.scheduleId, scheduleId), scheduleDayOwned))
      if (schedulePayload.days) {
        for (const day of schedulePayload.days) {
          await tx.insert(s.scheduleDays)
            .values({
              scheduleId,
              dayOfWeek: day.dayOfWeek,
              // Only a session this save leaves live on this program. That covers a stale client
              // naming a session this same save removed (the FK used to null it on delete and no
              // longer fires) and an id that is not one of this program's sessions at all, which
              // is stored as a rest day rather than refusing the whole program save.
              sessionId: day.sessionId && savedSessionIds.has(day.sessionId) ? day.sessionId : null,
            })
        }
      }
    }

    if (opts.voidPrescriptions) await voidProgramPrescriptionsIn(tx, userId, programId)

    return {
      ...program, id: programId, sessions: savedSessions,
      createdAt: pRow.createdAt, updatedAt: pRow.updatedAt,
    }
  }
  if (program.id) return withProgramWriteLock(db, userId, write)
  // #5198: a new program waits for the account row too, so its wait past the bound answers busy the same way.
  return db.transaction(write).catch((err: unknown) => {
    if (isLockWaitTimeout(err)) throw busyProgramWrite(db, userId, err)
    throw err
  })
}

/**
 * Deleting a program tombstones it (#4145): `deleted_at` is set, and the program's sessions, plan rows,
 * phase set and everything else stay exactly where they are, so an Undo can bring it back whole and a
 * device that has not synced can learn it is gone. Nothing purges a tombstone.
 *
 * The program lock is kept, for the same reason as before: it serialises the delete with the Coach's
 * and the check-in's writes to the program's plan rows (docs/lift-write-lock-order.md); busy is
 * `BusyError` (409). The write is one owner-scoped UPDATE on live rows:
 * a program that is already deleted, not this person's, or missing is a no-op that answers as done (a
 * retried or stale delete must not read as a failure, and the answer must not reveal whether an id exists).
 */
export async function deleteProgram(db: Db, userId: string, programId: string): Promise<void> {
  await withProgramWriteLock(db, userId, async tx => {
    // Zero rows is not an error: already deleted, missing and someone else's all answer the same, so a
    // stale or retried delete is not a failure and the answer never says whether an id exists.
    await tx.update(s.programs)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
  })
}

/**
 * Undo of `deleteProgram` (#4145): clears the tombstone on this person's deleted program. One UPDATE on
 * one row, so it takes no lock and cannot be one side of a lock cycle (docs/lift-write-lock-order.md).
 *
 *  - Only a tombstoned row: a live program, another person's, or a missing one is `NotFoundError` (404).
 *  - The name must still be free among live programs: a program created under the same name in the
 *    meantime is a 409 with a plain reason, not a 23505.
 *  - It comes back active only if nothing else is active now, so two programs are never both active.
 */
export async function restoreProgram(db: Db, userId: string, programId: string): Promise<Program> {
  const [row] = await db.select({ id: s.programs.id, name: s.programs.name, deletedAt: s.programs.deletedAt })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId)))
  if (!row || row.deletedAt == null) throw new NotFoundError('Program')
  const [clash] = await db.select({ id: s.programs.id }).from(s.programs)
    .where(and(eq(s.programs.userId, userId), eq(s.programs.name, row.name), isNull(s.programs.deletedAt)))
  if (clash) {
    throw new UserFacingError(`A program named "${row.name}" already exists. Rename it before undoing the delete.`, 409)
  }
  let restored: { id: string }[]
  try {
    restored = await db.update(s.programs)
      .set({
        deletedAt: null, updatedAt: new Date(),
        isActive: sql`${s.programs.isActive} AND NOT EXISTS (
          SELECT 1 FROM programs o WHERE o.user_id = ${userId} AND o.is_active AND o.deleted_at IS NULL AND o.id <> ${programId})`,
      })
      .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNotNull(s.programs.deletedAt)))
      .returning({ id: s.programs.id })
  } catch (e) {
    // A same-named program saved between the check and the update: the live-name index refuses it.
    if ((e as { code?: string }).code === '23505') {
      throw new UserFacingError(`A program named "${row.name}" already exists. Rename it before undoing the delete.`, 409)
    }
    throw e
  }
  if (restored.length === 0) throw new NotFoundError('Program')
  await stripDeletedSuffixFromOwnPhaseSets(db, userId, programId)
  const [program] = await programsWithChildren(db, await db.select().from(s.programs).where(eq(s.programs.id, programId)))
  return program
}

export async function removeSessionExercise(db: Db, userId: string, sessionExerciseId: string): Promise<boolean> {
  // Ownership: the row's session must belong to a program the user owns. Verify via join,
  // then tombstone by id (session_exercises has no user_id column of its own).
  const [owned] = await db
    .select({ id: s.sessionExercises.id, programId: s.programs.id })
    .from(s.sessionExercises)
    .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
    .innerJoin(s.programs, eq(s.programSessions.programId, s.programs.id))
    .where(and(
      eq(s.sessionExercises.id, sessionExerciseId),
      eq(s.programs.userId, userId),
      isNull(s.programs.deletedAt),
      isNull(s.sessionExercises.deletedAt),
    ))
    .limit(1)
  if (!owned) return false
  // LB-66: tombstone rather than delete, and bump the parent program so the pull delta re-sends
  // the subtree — the delta only carries a program whose `updated_at` moved, and it replaces the
  // client's children wholesale, so the bump is what makes the removal reach other devices at all.
  // #4601: the owner is in the write too, so it is safe without the read above.
  const tombstoned = await db.update(s.sessionExercises).set({ deletedAt: new Date() })
    .where(and(
      eq(s.sessionExercises.id, sessionExerciseId),
      sql`EXISTS (SELECT 1 FROM program_sessions ps JOIN programs p ON p.id = ps.program_id
        WHERE ps.id = session_exercises.session_id AND p.user_id = ${userId})`,
    )).returning({ id: s.sessionExercises.id })
  if (tombstoned.length === 0) return false
  await db.update(s.programs).set({ updatedAt: new Date() })
    .where(and(eq(s.programs.id, owned.programId), eq(s.programs.userId, userId)))
  return true
}

// ── Block Periodization ───────────────────────────────────────────────────────

export async function listProgramPhases(
  db: Db, userId: string, programId: string, { includeDeleted = false } = {},
): Promise<ProgramPhase[]> {
  // Scoped to the caller: the program's phase_set_id is a client-writable FK, so resolving it
  // unscoped let another user's phase names, types, durations and cycle structure render on this
  // user's workout screen (Q-129). The join is the same shape removeSessionExercise uses.
  const [prog] = await db
    .select({ phaseSetId: s.programs.phaseSetId })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), includeDeleted ? undefined : isNull(s.programs.deletedAt)))
    .limit(1)
  if (!prog?.phaseSetId) return []

  // The phases are read through the caller's own phase sets as well, so a `phase_set_id` that is
  // not the caller's resolves to no phases even if one was stored before the write paths checked it.
  const rows = await db.select({ phase: s.programPhases }).from(s.programPhases)
    .innerJoin(s.phaseSets, eq(s.phaseSets.id, s.programPhases.phaseSetId))
    .where(and(eq(s.programPhases.phaseSetId, prog.phaseSetId), eq(s.phaseSets.userId, userId)))
    .orderBy(asc(s.programPhases.position))
  return rows.map(r => rowToPhase(r.phase))
}

/**
 * True when `id` names a phase set belonging to `userId`, or is empty (nothing to check).
 *
 * `phase_sets.user_id` is NOT NULL and there is no shared or global set, so an id the caller does
 * not own is always wrong (Q-129). The one check behind every write that stores a client-supplied
 * `programs.phase_set_id`: the program save route and the Coach's program-phase apply. A malformed
 * id is `false`, not a driver error, for the reason `progressionStyleIdsOwned` gives.
 */
export async function phaseSetIdOwned(
  db: Db, userId: string, id: string | null | undefined,
): Promise<boolean> {
  if (id == null || id === '') return true
  if (!isUuid(id)) return false
  const [row] = await db.select({ id: s.phaseSets.id })
    .from(s.phaseSets)
    .where(and(eq(s.phaseSets.id, id), eq(s.phaseSets.userId, userId)))
    .limit(1)
  return !!row
}

/**
 * True when `id` names a session (live or tombstoned) of one of `userId`'s programs.
 *
 * `program_sessions` has no `user_id`; ownership is through `programs`. Used before a
 * client-supplied session id is stored as a link (`workout_sessions.programSessionId`).
 * A malformed id is `false`.
 */
export async function programSessionIdOwned(db: Db, userId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const [row] = await db.select({ id: s.programSessions.id })
    .from(s.programSessions)
    .innerJoin(s.programs, eq(s.programs.id, s.programSessions.programId))
    .where(and(eq(s.programSessions.id, id), eq(s.programs.userId, userId)))
    .limit(1)
  return !!row
}

/**
 * #4581: the kind of the program a session belongs to, and whether a workout row for it already exists, in
 * one statement. It stands where `programSessionIdOwned` stood in the log write, so that write asks the
 * database no more than it did: ownership, the program's kind (decided from the session's OWN program, not
 * the person's active one) and whether the stored workout row will decide the phase. Null for a session
 * that is not one of the caller's own (live or tombstoned), or a malformed id.
 */
export async function getProgramSessionContext(
  db: Db, userId: string, id: string, workoutSessionId?: string,
): Promise<{ programId: string; phaseMode: 'manual' | 'automatic' | 'ai_dynamic'; workoutSessionExists: boolean; workoutFinishedInBaseline: boolean } | null> {
  if (!isUuid(id)) return null
  const wsId = workoutSessionId && isUuid(workoutSessionId) ? workoutSessionId : null
  const [row] = await db.select({
    programId: s.programs.id,
    phaseMode: s.programs.phaseMode,
    workoutSessionExists: wsId
      ? sql<boolean>`EXISTS (SELECT 1 FROM workout_sessions w WHERE w.id = ${wsId} AND w.user_id = ${userId} AND w.deleted_at IS NULL)`
      : sql<boolean>`false`,
    // A workout of THIS session, already finished, stored as a baseline one: a set that lands in it now missed
    // the finish's baseline step, and the log runs that step again (see `log-exercise-core.ts`). Only a workout
    // finished in the session's CURRENT phase period (`completed_at >= phase_started_at`, the rule
    // `sessionCountsInPhaseSql` counts by): a resent set of a baseline workout from before a restart of the
    // baseline must not fill the new baseline's anchors from old training.
    workoutFinishedInBaseline: wsId
      ? sql<boolean>`EXISTS (SELECT 1 FROM workout_sessions w WHERE w.id = ${wsId} AND w.user_id = ${userId} AND w.deleted_at IS NULL AND w.completed_at IS NOT NULL AND w.phase_type = 'baseline' AND w.session_id = ${id}
          AND NOT EXISTS (SELECT 1 FROM session_periodization sp WHERE sp.user_id = ${userId} AND sp.program_session_id = ${id} AND sp.phase_started_at > w.completed_at))`
      : sql<boolean>`false`,
  })
    .from(s.programSessions)
    .innerJoin(s.programs, eq(s.programs.id, s.programSessions.programId))
    .where(and(eq(s.programSessions.id, id), eq(s.programs.userId, userId)))
    .limit(1)
  if (!row) return null
  return { programId: row.programId, phaseMode: row.phaseMode as 'manual' | 'automatic' | 'ai_dynamic', workoutSessionExists: row.workoutSessionExists === true, workoutFinishedInBaseline: row.workoutFinishedInBaseline === true }
}

export async function listPhaseSets(db: Db, userId: string): Promise<PhaseSetWithPhases[]> {
  const sets = await db
    .select()
    .from(s.phaseSets)
    // #4145: a deleted program's own phase set stays in the database for an Undo, but is not listed:
    // before the tombstone, deleting the program deleted the set too, so it never showed afterwards.
    .where(and(
      eq(s.phaseSets.userId, userId),
      sql`NOT EXISTS (SELECT 1 FROM programs op WHERE op.id = ${s.phaseSets.ownerProgramId} AND op.deleted_at IS NOT NULL)`,
    ))
    .orderBy(asc(s.phaseSets.createdAt))

  if (sets.length === 0) return []

  const primaryStyle = s.progressionStyles
  const allPhases = await db
    .select({
      phase:            s.programPhases,
      primaryStyleName: primaryStyle.name,
    })
    .from(s.programPhases)
    // RV-32: scoped to the caller. `program_phases.primary_style_id` is a client-supplied FK that
    // three write paths accepted without an ownership check, and this join is what turned a borrowed
    // id into someone else's style NAME on screen and inside an LLM prompt. Scoping it means a
    // reference the caller does not own reads as blank rather than as another user's words — which
    // stays true for rows written before the write guards existed.
    .leftJoin(primaryStyle, and(eq(primaryStyle.id, s.programPhases.primaryStyleId), eq(primaryStyle.userId, userId)))
    .where(inArray(s.programPhases.phaseSetId, sets.map(set => set.id)))
    .orderBy(asc(s.programPhases.position))

  const phasesBySetId = new Map<string, ProgramPhase[]>()
  for (const row of allPhases) {
    const { phase, primaryStyleName } = row
    if (!phase.phaseSetId) continue
    const list = phasesBySetId.get(phase.phaseSetId) ?? []
    list.push({ ...rowToPhase(phase), primaryStyleName: primaryStyleName ?? undefined })
    phasesBySetId.set(phase.phaseSetId, list)
  }

  return sets.map(set => ({
    id: set.id, name: set.name, isDefault: set.isDefault,
    ownerProgramId: set.ownerProgramId ?? undefined,
    templateBaseName: set.templateBaseName ?? undefined,
    phases: phasesBySetId.get(set.id) ?? [],
  }))
}

/**
 * #4145: a deleted program's own phase set stays (an Undo needs it), and phase set names are unique per
 * person. Before the tombstone, deleting the program freed the name, so making a program of the same
 * name from the same template worked. To keep that working, a set owned by a deleted program that holds
 * the wanted name is renamed out of the way ("<name> [deleted <id>]"). Nothing else about it changes.
 */
async function freePhaseSetNameFromDeletedPrograms(tx: Tx, userId: string, name: string): Promise<void> {
  await tx.execute(sql`
    UPDATE phase_sets ps SET name = ps.name || ' [deleted ' || left(ps.id::text, 8) || ']'
    WHERE ps.user_id = ${userId} AND ps.name = ${name}
      AND EXISTS (SELECT 1 FROM programs p WHERE p.id = ps.owner_program_id AND p.deleted_at IS NOT NULL)`)
}

/**
 * Undo of `freePhaseSetNameFromDeletedPrograms`: a restored program's own phase set that was renamed aside
 * ("<name> [deleted <id8>]") gets its name back, but only when no other set of this person holds it now.
 * If it is wanted, the suffix stays. Only the exact suffix this file wrote is removed.
 */
async function stripDeletedSuffixFromOwnPhaseSets(db: Db, userId: string, programId: string): Promise<void> {
  try {
    await db.execute(sql`
      UPDATE phase_sets ps
      SET name = left(ps.name, length(ps.name) - length(' [deleted ' || left(ps.id::text, 8) || ']'))
      WHERE ps.user_id = ${userId} AND ps.owner_program_id = ${programId}
        AND right(ps.name, length(' [deleted ' || left(ps.id::text, 8) || ']')) = ' [deleted ' || left(ps.id::text, 8) || ']'
        AND NOT EXISTS (
          SELECT 1 FROM phase_sets o WHERE o.user_id = ps.user_id AND o.id <> ps.id
            AND o.name = left(ps.name, length(ps.name) - length(' [deleted ' || left(ps.id::text, 8) || ']')))`)
  } catch (e) {
    // A set took the name between the check and the update: the suffix stays, the restore still stands.
    if ((e as { code?: string }).code !== '23505') throw e
  }
}

/**
 * #5198: the first of `wanted`, `wanted (2)`, … that no other set of this person's has. For a set renamed
 * along with its program: nobody typed this name, so there is nothing to refuse.
 */
async function freePhaseSetName(tx: Tx, userId: string, wanted: string, ownId: string): Promise<string> {
  const taken = new Set((await tx.select({ name: s.phaseSets.name }).from(s.phaseSets)
    .where(and(eq(s.phaseSets.userId, userId), ne(s.phaseSets.id, ownId)))).map(r => r.name))
  let name = wanted
  for (let n = 2; taken.has(name); n++) name = `${wanted} (${n})`
  return name
}

/** #5172: `(user_id, name)` is unique. A second save of one name is answered in words, not by the index.
 *  `ownId` is the set being renamed, which may keep its name (#5191). */
async function refuseTakenPhaseSetName(db: Db, userId: string, name: string, ownId?: string): Promise<void> {
  const [taken] = await db.select({ id: s.phaseSets.id }).from(s.phaseSets)
    .where(and(eq(s.phaseSets.userId, userId), eq(s.phaseSets.name, name), ownId ? ne(s.phaseSets.id, ownId) : undefined)).limit(1)
  if (taken) throw new UserFacingError(`A phase set named "${name}" already exists`, 409)
}

export async function createPhaseSet(
  db: Db,
  userId: string,
  name: string,
  phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[],
): Promise<PhaseSetWithPhases> {
  return db.transaction(async tx => {
    await lockAccountRowForReplace(tx as never, userId) // #5124, #5172
    const setId = randomUUID()
    await freePhaseSetNameFromDeletedPrograms(tx, userId, name)
    await refuseTakenPhaseSetName(tx as never, userId, name)
    await tx.insert(s.phaseSets).values({ id: setId, userId, name, isDefault: false })

    const saved = phases.length
      ? (await tx.insert(s.programPhases).values(phases.map(phase => ({
          phaseSetId: setId,
          position: phase.position, name: phase.name,
          durationCycles: phase.durationCycles, phaseType: phase.phaseType,
          primaryStyleId: phase.primaryStyleId ?? null,
          secondaryStyleId: phase.secondaryStyleId ?? null,
        }))).returning()).map(rowToPhase)
      : []
    return { id: setId, name, isDefault: false, phases: saved }
  })
}

export async function createOwnedPhaseSetClone(
  db: Db,
  userId: string,
  templateBaseName: string,
  programName: string,
  phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[],
): Promise<PhaseSetWithPhases> {
  const name = buildOwnedPhaseSetName(templateBaseName, programName)
  return db.transaction(async tx => {
    await lockAccountRowForReplace(tx as never, userId) // #5124, #5172
    const setId = randomUUID()
    await freePhaseSetNameFromDeletedPrograms(tx, userId, name)
    await refuseTakenPhaseSetName(tx as never, userId, name)
    await tx.insert(s.phaseSets).values({ id: setId, userId, name, isDefault: false, templateBaseName })

    const saved = phases.length
      ? (await tx.insert(s.programPhases).values(phases.map(phase => ({
          phaseSetId: setId,
          position: phase.position, name: phase.name,
          durationCycles: phase.durationCycles, phaseType: phase.phaseType,
          primaryStyleId: phase.primaryStyleId ?? null,
          secondaryStyleId: phase.secondaryStyleId ?? null,
        }))).returning()).map(rowToPhase)
      : []
    return { id: setId, name, isDefault: false, templateBaseName, phases: saved }
  })
}

export async function linkPhaseSetOwnership(db: Db, phaseSetId: string, programId: string, userId: string): Promise<void> {
  await db.update(s.phaseSets)
    .set({ ownerProgramId: programId })
    .where(and(eq(s.phaseSets.id, phaseSetId), eq(s.phaseSets.userId, userId)))
}

export async function updatePhaseSet(
  db: Db,
  phaseSetId: string,
  userId: string,
  name: string,
  phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[],
): Promise<PhaseSetWithPhases> {
  const [existing] = await db
    .select()
    .from(s.phaseSets)
    .where(and(eq(s.phaseSets.id, phaseSetId), eq(s.phaseSets.userId, userId)))
    .limit(1)
  if (!existing) throw new NotFoundError('Phase set')
  if (existing.isDefault) throw new UserFacingError('Default phase set cannot be modified', 403)

  return db.transaction(async tx => {
    await lockAccountRowForReplace(tx as never, userId) // #5124, #5172
    await freePhaseSetNameFromDeletedPrograms(tx, userId, name)
    await refuseTakenPhaseSetName(tx as never, userId, name, phaseSetId)
    // #4601: the owner is in the write; no row means the set changed hands since the read, and the
    // throw rolls the transaction back before its phases are replaced.
    const renamed = await tx.update(s.phaseSets).set({ name })
      .where(and(eq(s.phaseSets.id, phaseSetId), eq(s.phaseSets.userId, userId))).returning({ id: s.phaseSets.id })
    if (renamed.length === 0) throw new NotFoundError('Phase set')
    await tx.delete(s.programPhases).where(eq(s.programPhases.phaseSetId, phaseSetId))

    const saved = phases.length
      ? (await tx.insert(s.programPhases).values(phases.map(phase => ({
          phaseSetId,
          position: phase.position, name: phase.name,
          durationCycles: phase.durationCycles, phaseType: phase.phaseType,
          primaryStyleId: phase.primaryStyleId ?? null,
          secondaryStyleId: phase.secondaryStyleId ?? null,
        }))).returning()).map(rowToPhase)
      : []
    return { id: phaseSetId, name, isDefault: existing.isDefault, phases: saved }
  })
}

export async function deletePhaseSet(db: Db, phaseSetId: string, userId: string): Promise<void> {
  const [existing] = await db
    .select()
    .from(s.phaseSets)
    .where(and(eq(s.phaseSets.id, phaseSetId), eq(s.phaseSets.userId, userId)))
    .limit(1)
  if (!existing) throw new NotFoundError('Phase set')
  if (existing.isDefault) throw new UserFacingError('Cannot delete the default phase set', 403)

  // Scoped to the caller: an unscoped probe both blocked this user's delete on a stranger's
  // program and named that program in an error surfaced verbatim to the client (Q-129).
  const using = await db
    .select({ name: s.programs.name })
    .from(s.programs)
    .where(and(eq(s.programs.phaseSetId, phaseSetId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
  if (using.length > 0) {
    throw new UserFacingError(`In use by: ${using.map(p => p.name).join(', ')}`, 400)
  }
  await db.delete(s.phaseSets).where(and(eq(s.phaseSets.id, phaseSetId), eq(s.phaseSets.userId, userId)))
}

export async function updateProgramPhaseSettings(
  db: Db,
  programId: string,
  userId: string,
  settings: { phaseMode?: 'manual' | 'automatic' | 'ai_dynamic'; startedAt?: string | null; sessionsPerCycle?: number | null; phaseSetId?: string | null; blockWeeks?: number | null },
): Promise<void> {
  const set: Record<string, unknown> = {}
  if (settings.phaseMode !== undefined) set.phaseMode = settings.phaseMode
  if ('startedAt' in settings) set.startedAt = settings.startedAt ?? null
  if ('sessionsPerCycle' in settings) set.sessionsPerCycle = settings.sessionsPerCycle ?? null
  if ('phaseSetId' in settings) set.phaseSetId = settings.phaseSetId ?? null
  if ('blockWeeks' in settings) set.blockWeeks = settings.blockWeeks ?? null

  // A program entering automatic phase mode (the first time, or back from another mode,
  // #5196) has its block-cycle reference point anchored from its training history. An
  // anchor on a program already automatic is never overwritten, so later saves and
  // migrations can't silently reset progress.
  if (settings.phaseMode === 'automatic') {
    if (!('startedAt' in settings)) {
      set.startedAt = sql`COALESCE(${s.programs.startedAt}, ${todayInTz()})`
    }

    const [existing] = await db
      .select({ cycleAnchorAt: s.programs.cycleAnchorAt, phaseSetId: s.programs.phaseSetId, phaseMode: s.programs.phaseMode })
      .from(s.programs)
      .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))

    if (existing && (!existing.cycleAnchorAt || existing.phaseMode !== 'automatic')) {
      const phaseSetId = 'phaseSetId' in settings ? (settings.phaseSetId ?? null) : existing.phaseSetId
      set.cycleAnchorAt = await cycleAnchorFromHistory(db, userId, programId, phaseSetId)
    }
  }

  if (!Object.keys(set).length) return

  // #5099: a changed approach, set or cycle length is a new version of the program. The same values
  // written again (the template route does, after its save) are not.
  const changed = [
    settings.phaseMode !== undefined ? sql`${s.programs.phaseMode} IS DISTINCT FROM ${settings.phaseMode}` : null,
    'phaseSetId' in settings ? sql`${s.programs.phaseSetId} IS DISTINCT FROM ${settings.phaseSetId ?? null}::uuid` : null,
    'blockWeeks' in settings ? sql`${s.programs.blockWeeks} IS DISTINCT FROM ${settings.blockWeeks ?? null}::int` : null,
    'sessionsPerCycle' in settings ? sql`${s.programs.sessionsPerCycle} IS DISTINCT FROM ${settings.sessionsPerCycle ?? null}::int` : null,
  ].filter(part => part != null)
  if (changed.length) {
    set.updatedAt = sql`CASE WHEN ${sql.join(changed, sql` OR `)} THEN now() ELSE ${s.programs.updatedAt} END`
  }

  await db.update(s.programs).set(set)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
}

export async function countSessionsSinceStart(db: Db, userId: string, programId: string): Promise<number> {
  // Every program's workouts together. #5196: no automatic program's phase is read from this any more
  // (`countAllSessionsSinceStart` and `readProgramPhaseNow` do that); it is left for the Coach's previews on
  // programs of the other kinds, whose numbers did not change.
  const [prog] = await db
    .select({ cycleAnchorAt: s.programs.cycleAnchorAt, startedAt: s.programs.startedAt })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      eq(s.workoutSessions.isEarlyDeload, false),
      isNull(s.workoutSessions.deletedAt),
      sql.raw(notEmptiedWorkoutSql()),
      sql`${s.workoutSessions.phaseType} IS DISTINCT FROM ${NO_PROGRAM_PHASE}`,
      sql`${s.workoutSessions.startedAt} > coalesce(${prog?.cycleAnchorAt ?? null}, ${prog?.startedAt ?? null}::timestamptz, '-infinity'::timestamptz)`,
    ))
  return row?.count ?? 0
}

// Keyed by program-session id (`workout_sessions.session_id`), NOT session name —
// renaming a session must not reset its phase progress (session identity = DB id, WK-15).
// The id is stable across renames and config-save recreations (the save path re-points
// `session_id` at the recreated row). Legacy rows with a null `session_id` — very old logs
// and every APK-sync-created row (the sync path stamps no program-session id) — are resolved
// to their current program-session by matching `session_name` within THIS program. Rows that
// match no current session (a renamed-away or deleted session) are omitted: no caller ever
// looks them up (callers only query current sessions, all of which resolve to an id).
//
// #5196: only this program's workouts count (`loggedAsSession`, given the removed session ids).
// #5202: `before` counts only the workouts trained before that moment, for a workout that is uploaded late.
// One trained at or before the anchor has none before it in this block, which would read it as the first
// phase (a deload trained before "Recalculate" stored as a full workout); it counts them all instead.
export async function countAllSessionsSinceStart(
  db: Db, userId: string, programId: string,
  opts: { includeDeleted?: boolean; before?: Date } = {},
): Promise<Map<string, number>> {
  const { live, removedIds } = await programSessionsForCount(db, programId)
  const sessionNameLower = sql<string>`lower(${s.workoutSessions.sessionName})`
  const rows = await db
    .select({
      sessionId: s.workoutSessions.programSessionId,
      sessionName: sessionNameLower,
      count: sql<number>`count(*)::int`,
    })
    .from(s.workoutSessions)
    .where(await countedWorkouts(db, userId, programId, opts))
    .groupBy(s.workoutSessions.programSessionId, sessionNameLower)

  return foldSessionCounts(live, removedIds, rows)
}

/** Which workouts a program's cycle counts are made of (see the notes above). */
async function countedWorkouts(
  db: Db, userId: string, programId: string,
  { includeDeleted = false, before }: { includeDeleted?: boolean; before?: Date },
) {
  const [prog] = await db
    .select({ cycleAnchorAt: s.programs.cycleAnchorAt, startedAt: s.programs.startedAt })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), includeDeleted ? undefined : isNull(s.programs.deletedAt)))

  return and(
    eq(s.workoutSessions.userId, userId),
    eq(s.workoutSessions.isEarlyDeload, false),
    isNull(s.workoutSessions.deletedAt),
    sql.raw(notEmptiedWorkoutSql()),
    sql`${s.workoutSessions.phaseType} IS DISTINCT FROM ${NO_PROGRAM_PHASE}`,
    sql`${s.workoutSessions.startedAt} > coalesce(${prog?.cycleAnchorAt ?? null}, ${prog?.startedAt ?? null}::timestamptz, '-infinity'::timestamptz)`,
    before ? sql`(${s.workoutSessions.startedAt} < ${before.toISOString()}::timestamptz
      OR ${before.toISOString()}::timestamptz <= coalesce(${prog?.cycleAnchorAt?.toISOString() ?? null}::timestamptz, ${prog?.startedAt ?? null}::timestamptz, '-infinity'::timestamptz))` : undefined,
  )
}

/**
 * #5196: the same workouts one by one, each with its session and start, for the question a count cannot
 * answer: whether every session being trained has finished the block (`blockFinished`).
 */
export async function listCountedWorkouts(
  db: Db, userId: string, programId: string, opts: { before?: Date } = {},
): Promise<{ sessionId: string; startedAt: Date }[]> {
  const { live, removedIds } = await programSessionsForCount(db, programId)
  const rows = await db
    .select({
      sessionId: s.workoutSessions.programSessionId,
      sessionName: s.workoutSessions.sessionName,
      startedAt: s.workoutSessions.startedAt,
    })
    .from(s.workoutSessions)
    .where(await countedWorkouts(db, userId, programId, opts))

  return rows.flatMap(r => {
    const id = programSessionFor({ programSessionId: r.sessionId, sessionName: r.sessionName.toLowerCase() }, live, removedIds)?.id
    return id ? [{ sessionId: id, startedAt: r.startedAt }] : []
  })
}

/** One group of completed workouts: the program-session id they carry (null on legacy and APK-sync rows), the lower-cased name, how many. */
type SessionCountGroup = { sessionId: string | null; sessionName: string; count: number }

/** Resolves the groups to a count per current program-session id. Another program's rows resolve to none. */
export function foldSessionCounts(
  progSessions: { id: string; name: string }[], removedIds: ReadonlySet<string>, rows: SessionCountGroup[],
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const r of rows) {
    // `loggedAsSession`: a live id decides; no id, or a removed session of this program, falls back to the
    // name (#4329, #5196).
    const id = programSessionFor({ programSessionId: r.sessionId, sessionName: r.sessionName }, progSessions, removedIds)?.id
    if (!id) continue
    counts.set(id, (counts.get(id) ?? 0) + r.count)
  }
  return counts
}

/**
 * A program's phases and the completed-session counts that place each session in them, in ONE
 * statement (#4050). `listProgramPhases` and `countAllSessionsSinceStart` each re-read the program
 * row, and the counts read the session names too: 5 statements for what the program row, one phase
 * query and one grouped count already hold. The scoping, the rows and the counts are exactly those
 * two functions': the program and the phase set are the caller's, the phases are in position order,
 * the counts are the same grouped query folded by `foldSessionCounts`.
 *
 * A program with no phases (no phase set, or an empty one) returns an empty count map: a count only
 * places a session inside a phase, so with no phase there is nothing for it to place. It is a plain
 * read: no lock, no `FOR UPDATE`, no write (docs/lift-write-lock-order.md).
 *
 * The anchor is compared at millisecond precision: `countAllSessionsSinceStart` passes it through a
 * JS Date, which drops the microseconds, and the two reads must count the same rows.
 */
export async function getProgramPhaseState(
  db: Db, userId: string, programId: string,
): Promise<{ phases: ProgramPhase[]; sessionCounts: Map<string, number> }> {
  const { rows } = await db.execute<{ phases: PhaseJson[]; names: { id: string; name: string; removed: boolean }[]; groups: SessionCountGroup[] }>(sql`
    WITH prog AS (
      SELECT p.id, p.phase_set_id, p.cycle_anchor_at, p.started_at
      FROM programs p WHERE p.id = ${programId} AND p.user_id = ${userId} AND p.deleted_at IS NULL
    ), ph AS (
      SELECT pp.* FROM prog
      JOIN phase_sets ps ON ps.id = prog.phase_set_id AND ps.user_id = ${userId}
      JOIN program_phases pp ON pp.phase_set_id = ps.id
    )
    SELECT
      (SELECT coalesce(json_agg(json_build_object(
          'id', ph.id, 'phaseSetId', ph.phase_set_id, 'position', ph.position, 'name', ph.name,
          'durationCycles', ph.duration_cycles, 'phaseType', ph.phase_type,
          'primaryStyleId', ph.primary_style_id, 'secondaryStyleId', ph.secondary_style_id
        ) ORDER BY ph.position), '[]'::json) FROM ph) AS phases,
      (SELECT coalesce(json_agg(json_build_object('id', x.id, 'name', x.name, 'removed', x.deleted_at IS NOT NULL)), '[]'::json)
         FROM program_sessions x
        WHERE x.program_id = ${programId} AND EXISTS (SELECT 1 FROM ph)) AS names,
      (SELECT coalesce(json_agg(json_build_object('sessionId', g.sid, 'sessionName', g.sname, 'count', g.cnt)), '[]'::json)
         FROM (
           SELECT w.session_id AS sid, lower(w.session_name) AS sname, count(*)::int AS cnt
           FROM workout_sessions w, prog
           WHERE w.user_id = ${userId} AND w.is_early_deload = false AND w.deleted_at IS NULL
             AND ${sql.raw(notEmptiedWorkoutSql('w'))}
             AND w.phase_type IS DISTINCT FROM ${NO_PROGRAM_PHASE}
             AND w.started_at > coalesce(date_trunc('milliseconds', prog.cycle_anchor_at), prog.started_at::timestamptz, '-infinity'::timestamptz)
             AND EXISTS (SELECT 1 FROM ph)
           GROUP BY w.session_id, lower(w.session_name)
         ) g) AS groups
  `)
  const row = rows[0]
  if (!row || row.phases.length === 0) return { phases: [], sessionCounts: new Map() }
  return {
    phases: row.phases.map(p => ({
      id: p.id,
      phaseSetId: p.phaseSetId!,
      position: p.position,
      name: p.name,
      durationCycles: p.durationCycles,
      phaseType: p.phaseType as ProgramPhaseType,
      primaryStyleId: p.primaryStyleId ?? undefined,
      secondaryStyleId: p.secondaryStyleId ?? undefined,
    })),
    sessionCounts: foldSessionCounts(
      row.names.filter(n => !n.removed), new Set(row.names.filter(n => n.removed).map(n => n.id)), row.groups,
    ),
  }
}

type PhaseJson = {
  id: string; phaseSetId: string | null; position: number; name: string; durationCycles: number
  phaseType: string; primaryStyleId: string | null; secondaryStyleId: string | null
}

export async function autoRecalibrateCycleAnchor(db: Db, userId: string, programId: string): Promise<void> {
  const [prog] = await db
    .select({ phaseSetId: s.programs.phaseSetId })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))

  const anchor = await cycleAnchorFromHistory(db, userId, programId, prog?.phaseSetId ?? null)

  await db.update(s.programs)
    .set({ cycleAnchorAt: anchor, startedAt: toAestDateStr(anchor) })
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
}

/** #5196: the block's start as it is now, to the millisecond; what `startNewBlock` is later told it saw. */
export async function getCycleAnchor(db: Db, userId: string, programId: string): Promise<string | null> {
  const [row] = await db
    .select({ cycleAnchorAt: s.programs.cycleAnchorAt })
    .from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
  return row?.cycleAnchorAt?.toISOString() ?? null
}

/**
 * #5196: starts an automatic program's block again from `at`, and remembers it (#5320). Only the anchor moves: workouts, weights and
 * records stay. Written only while the anchor is still the one the caller saw, so a double tap, a retry or a
 * second phone cannot move it twice. False when nothing was written.
 */
export async function startNewBlock(
  db: Db, userId: string, programId: string, seenAnchor: string | null, at: Date,
): Promise<boolean> {
  const rows = await db.update(s.programs)
    .set({ cycleAnchorAt: at, blockStartedAt: at })
    .where(and(
      eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt),
      eq(s.programs.phaseMode, 'automatic'),
      sql`date_trunc('milliseconds', ${s.programs.cycleAnchorAt}) IS NOT DISTINCT FROM ${seenAnchor}::timestamptz`,
    ))
    .returning({ id: s.programs.id })
  return rows.length > 0
}

export async function getActiveProgramWithPhases(db: Db, userId: string) {
  const prog = await getActiveProgram(db, userId)
  if (!prog || prog.phaseMode !== 'automatic' || !prog.startedAt) return null
  const phases = await listProgramPhases(db, userId, prog.id)
  return { program: prog, phases }
}

/**
 * #5202: the program a workout was trained on, with its phases, whether it is still the active one or has
 * been deleted since. For a log that arrives after that changed; everything else reads the live programs.
 */
export async function getProgramForLateLog(
  db: Db, userId: string, programId: string,
): Promise<{ program: Program; phases: ProgramPhase[] } | null> {
  const [program] = await programsWithChildren(db, await db.select().from(s.programs)
    .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId))))
  if (!program) return null
  return { program, phases: await listProgramPhases(db, userId, programId, { includeDeleted: true }) }
}

export async function confirmEarlyDeload(db: Db, userId: string, programId: string, today: string, timezone = DEFAULT_TZ): Promise<void> {
  const [y, m, d] = today.split('-').map(Number)
  const dayStart = aestMidnight(y, m, d, timezone)
  const dayEnd   = aestMidnight(y, m, d + 1, timezone)
  await db.transaction(async tx => {
    // A manual program has no deload to apply: refuse before anything is written (#4114).
    const [prog] = await tx.select({ phaseMode: s.programs.phaseMode }).from(s.programs)
      .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
    if (prog && !earlyDeloadApplies(prog.phaseMode)) throw new EarlyDeloadNotAvailableError()
    await tx.update(s.programs)
      .set({ earlyDeloadWeekStart: today })
      .where(and(eq(s.programs.id, programId), eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
    await tx.update(s.workoutSessions)
      .set({ isEarlyDeload: true })
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, dayStart),
        lt(s.workoutSessions.startedAt, dayEnd),
      ))
  })
}

// ── Progression Styles ────────────────────────────────────────────────────────

/**
 * True when every id supplied is a progression style belonging to `userId` (RV-32).
 *
 * `progression_styles.user_id` is NOT NULL and there is no shared or global style, so an id the
 * caller does not own is always wrong. The narrow shape matters: the three write paths that needed
 * this include `logExerciseFromPayload`, which runs on every logged set — `listProgressionStyles`
 * would be two queries and a full hydrate of every style's sets to answer one boolean.
 *
 * A malformed id is `false`, not a throw: the column is `uuid`, so passing one through would reach
 * the driver as `22P02` and surface as an opaque 500 — the shape RV-33 is about.
 */
export async function progressionStyleIdsOwned(
  db: Db, userId: string, ids: (string | null | undefined)[],
): Promise<boolean> {
  const wanted = [...new Set(ids.filter((v): v is string => typeof v === 'string' && v.length > 0))]
  if (!wanted.length) return true
  if (!wanted.every(isUuid)) return false
  const rows = await db.select({ id: s.progressionStyles.id })
    .from(s.progressionStyles)
    .where(and(eq(s.progressionStyles.userId, userId), inArray(s.progressionStyles.id, wanted)))
  return rows.length === wanted.length
}

export async function listProgressionStyles(db: Db, userId: string): Promise<ProgressionStyle[]> {
  const styleRows = await db.select().from(s.progressionStyles)
    .where(eq(s.progressionStyles.userId, userId))
    .orderBy(asc(s.progressionStyles.name))
  if (!styleRows.length) return []

  const styleIds = styleRows.map(r => r.id)
  const setRows = await db.select().from(s.styleSets)
    .where(inArray(s.styleSets.styleId, styleIds))
    .orderBy(asc(s.styleSets.styleId), asc(s.styleSets.setNumber))

  return styleRows.map(r => ({
    id: r.id, userId: r.userId, name: r.name,
    sets: setRows
      .filter(ss => ss.styleId === r.id)
      .map<StyleSet>(ss => ({
        id: ss.id, styleId: ss.styleId, setNumber: ss.setNumber,
        pct: ss.pct, reps: ss.reps, restSec: ss.restSec, useFor1rm: ss.useFor1rm,
      })),
  }))
}

export async function saveProgressionStyle(db: Db, userId: string, style: ProgressionStyle): Promise<ProgressionStyle> {
  return db.transaction(async tx => {
    let styleId: string
    if (style.id) {
      // Bump updatedAt so set-only edits (which don't change the name) still
      // surface in the sync delta, which keys the style subtree off this column.
      // Row-count guard: a forged id belonging to another user must not reach the
      // unscoped styleSets delete/re-insert below.
      const updated = await tx.update(s.progressionStyles)
        .set({ name: style.name, updatedAt: new Date() })
        .where(and(eq(s.progressionStyles.id, style.id), eq(s.progressionStyles.userId, userId)))
        .returning({ id: s.progressionStyles.id })
      if (updated.length === 0) throw new NotFoundError('Progression style')
      styleId = updated[0].id
    } else {
      const [sRow] = await tx.insert(s.progressionStyles)
        .values({ userId, name: style.name })
        .onConflictDoUpdate({
          target: [s.progressionStyles.userId, s.progressionStyles.name],
          set: { name: sql`EXCLUDED.name` },
        })
        .returning()
      styleId = sRow.id
    }

    await tx.delete(s.styleSets).where(eq(s.styleSets.styleId, styleId))
    const savedSets: StyleSet[] = style.sets.length
      ? (await tx.insert(s.styleSets)
          .values(style.sets.map(set => ({
            ...(set.id ? { id: set.id } : {}),
            styleId, setNumber: set.setNumber, pct: set.pct,
            reps: set.reps, restSec: set.restSec, useFor1rm: set.useFor1rm,
          })))
          .returning())
          .map((setRow, i) => ({ ...style.sets[i], id: setRow.id, styleId }))
      : []

    return { ...style, id: styleId, userId, sets: savedSets }
  })
}

export async function deleteProgressionStyle(db: Db, userId: string, styleId: string): Promise<void> {
  await db.delete(s.progressionStyles)
    .where(and(eq(s.progressionStyles.id, styleId), eq(s.progressionStyles.userId, userId)))
}

/**
 * #4796. The caller's own finished workouts since `from`, each with the program its session belongs to: the
 * trainee-side read behind Program follow-through. The owner is checked on `workout_sessions` AND on `programs`
 * in SQL, so a session pointing at another account's program (or a program of another account's session) never
 * comes back. A deleted workout, program or program session is left out. Ids and times only, no health value;
 * newest first, at most `limit` rows.
 */
export async function listFinishedSessionsByProgram(
  db: Db, userId: string, from: Date, limit = 500,
): Promise<{ programId: string; programSessionId: string; completedAt: Date }[]> {
  const rows = await db
    .select({
      programId: s.programs.id,
      programSessionId: s.programSessions.id,
      completedAt: s.workoutSessions.completedAt,
    })
    .from(s.workoutSessions)
    .innerJoin(s.programSessions, eq(s.programSessions.id, s.workoutSessions.programSessionId))
    .innerJoin(s.programs, and(eq(s.programs.id, s.programSessions.programId), eq(s.programs.userId, userId)))
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNull(s.workoutSessions.deletedAt),
      isNull(s.programSessions.deletedAt),
      isNull(s.programs.deletedAt),
      isNotNull(s.workoutSessions.completedAt),
      gte(s.workoutSessions.completedAt, from),
    ))
    .orderBy(desc(s.workoutSessions.completedAt))
    .limit(Math.min(Math.max(1, Math.floor(limit)), 500))
  return rows.flatMap(r => (r.completedAt ? [{ programId: r.programId, programSessionId: r.programSessionId, completedAt: r.completedAt }] : []))
}

export type ProgramExerciseIds = { sessions: { position: number; exercises: { position: number; exerciseId: string | null }[] }[] }

/**
 * #4835. The shared exercise library id of every live exercise of one of the caller's own programs, by session and
 * exercise position, for the Trials that match exercises by id (What's new in a program I was sent, Friends'
 * numbers for tonight's lifts). `null` when the program is not the caller's, is deleted or does not exist, so the
 * route answers 404 for all three alike. The owner is checked on `programs.user_id` in SQL. Deleted sessions and
 * exercises are left out. An exercise with no library row, or whose library row is a custom entry (`created_by`
 * set, someone's own addition), answers `exerciseId: null`: a custom row's id never leaves the server. Ids and
 * positions only: no name, muscle or load.
 */
export async function programExerciseIds(db: Db, userId: string, programId: string): Promise<ProgramExerciseIds | null> {
  const { rows: found } = await db.execute<{ id: string }>(sql`
    SELECT id FROM programs WHERE id = ${programId}::uuid AND user_id = ${userId}::uuid AND deleted_at IS NULL`)
  if (found.length === 0) return null
  const { rows } = await db.execute<{ session_position: number; exercise_position: number | null; exercise_id: string | null }>(sql`
    SELECT ps.position AS session_position, se.position AS exercise_position,
           CASE WHEN el.created_by IS NULL THEN el.id END AS exercise_id
    FROM programs p
    JOIN program_sessions ps ON ps.program_id = p.id AND ps.deleted_at IS NULL
    LEFT JOIN session_exercises se ON se.session_id = ps.id AND se.deleted_at IS NULL
    LEFT JOIN exercise_library el ON el.id = se.exercise_id
    WHERE p.id = ${programId}::uuid AND p.user_id = ${userId}::uuid AND p.deleted_at IS NULL
    ORDER BY ps.position, se.position`)
  const sessions = new Map<number, { position: number; exercises: { position: number; exerciseId: string | null }[] }>()
  for (const r of rows) {
    const entry = sessions.get(r.session_position) ?? { position: r.session_position, exercises: [] }
    sessions.set(r.session_position, entry)
    if (r.exercise_position !== null) entry.exercises.push({ position: r.exercise_position, exerciseId: r.exercise_id })
  }
  return { sessions: [...sessions.values()] }
}
