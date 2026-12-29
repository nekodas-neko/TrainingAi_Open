// #5196: the one phase of an automatic program, for a screen that names it for the program as a whole.
//
// Each session moves through the phases on its own count (`resolveSessionPhase`, what the workout screen
// shows), so "the program's phase" is that of the session the app suggests next, as `getNextSession` picks
// it. There is no second formula here: the count and the phase come from the functions the workout screen
// uses. Imports no `@/lib/data` at runtime, for the reason `log-exercise-core.ts` gives.
import { resolveSessionPhase } from './read-session'
import type { PhaseStatus } from './session-data'
import { todayInTz } from '@trainingai/shared/date-utils'
import type { Program, ProgramSession } from '@trainingai/shared/types/program'
import type { WorkoutRepository } from '@/lib/data/repository'

/** The session standing for the program: the one up next, else its first (a program with no rotation read). */
export function upNextProgramSession(program: Program, upNextSessionId: string | undefined): ProgramSession | undefined {
  return program.sessions.find(s => s.id === upNextSessionId)
    ?? [...program.sessions].sort((a, b) => a.position - b.position)[0]
}

export interface ProgramPhaseNow {
  status: PhaseStatus
  /** A cycle is each of the program's sessions once. */
  sessionsPerCycle: number
  /** The position in sessions: whole cycles of the session up next, plus the sessions already ahead of it. */
  sessionsCounted: number
  /** #5196: the phase a new block starts at (the first with any length). */
  firstPhaseName: string
  /** When the workout under way started, if one is: it is left out of every figure here. */
  openSince: Date | undefined
}

/**
 * The counts the program-wide phase is read from. A workout counts for its session from its first set, so
 * while the one up next is unfinished today the phase would read a step ahead and go back when it is
 * finished. The counts from before it started give the phase it started on, the one stored on it.
 * (`getProgramPhaseState` already leaves out a workout under way, #5309; this also covers one from today
 * that has gone quiet.)
 */
export async function programPhaseCounts(
  repo: Pick<WorkoutRepository, 'countAllSessionsSinceStart'>,
  userId: string,
  programId: string,
  sessionCounts: Map<string, number>,
  openSince: Date | undefined,
): Promise<Map<string, number>> {
  return openSince ? repo.countAllSessionsSinceStart(userId, programId, { before: openSince }) : sessionCounts
}

/** `null` for a program that is not automatic or has no phases. `program` is the active one. */
export async function readProgramPhaseNow(
  repo: Pick<WorkoutRepository, 'getProgramPhaseState' | 'getNextSession' | 'countAllSessionsSinceStart'>,
  userId: string,
  program: Program,
  tz: string,
): Promise<ProgramPhaseNow | null> {
  if (program.phaseMode !== 'automatic') return null
  const { phases, sessionCounts: allCounts } = await repo.getProgramPhaseState(userId, program.id)
  if (phases.length === 0) return null
  const next = await repo.getNextSession(userId, tz, program)
  const session = upNextProgramSession(program, next.upNextSessionId)
  const sessionCounts = await programPhaseCounts(repo, userId, program.id, allCounts, next.upNextOpenSince)
  const count = session ? sessionCounts.get(session.id) ?? 0 : 0
  const status = resolveSessionPhase({
    program, todayStr: todayInTz(tz), allPhases: phases, thisSessionCount: count, periodization: null,
  }).phaseStatus
  if (!status) return null
  const sessionsPerCycle = Math.max(1, program.sessions.length)
  const ahead = program.sessions.filter(s => (sessionCounts.get(s.id) ?? 0) > count).length
  const firstPhaseName = (phases.find(p => p.durationCycles > 0) ?? phases[0]).name
  return { status, firstPhaseName, openSince: next.upNextOpenSince, sessionsPerCycle, sessionsCounted: count * sessionsPerCycle + Math.min(ahead, sessionsPerCycle - 1) }
}

/** #5196: how long after the first session finishes the block the others have to catch up. */
const CATCH_UP_MS = 14 * 86_400_000

/**
 * #5196: whether a new block can be started. It is finished from the first moment every session trained so
 * far had done all of the block's cycles, and stays finished: a session added or first trained after that
 * changes nothing. Otherwise it is finished 14 days after the first session did its last cycle, whatever
 * the others have done. `workouts` are the block's counted ones, in any order.
 */
export function blockFinished(
  workouts: { sessionId: string; startedAt: Date }[],
  blockCycles: number,
  now: Date,
): boolean {
  if (blockCycles <= 0) return false
  const done = new Map<string, number>()
  let behind = 0
  let firstDoneAt: number | undefined
  for (const { sessionId, startedAt } of [...workouts].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    const count = (done.get(sessionId) ?? 0) + 1
    done.set(sessionId, count)
    if (count === 1 && blockCycles > 1) behind++
    if (count === blockCycles) {
      if (blockCycles > 1) behind--
      firstDoneAt ??= startedAt.getTime()
    }
    if (behind === 0) return true
  }
  return firstDoneAt !== undefined && now.getTime() - firstDoneAt >= CATCH_UP_MS
}

/** #5196: the one answer to "can a new block be started", for the offer and for the write alike. */
export async function newBlockDue(
  repo: Pick<WorkoutRepository, 'listCountedWorkouts'>,
  userId: string,
  programId: string,
  phase: ProgramPhaseNow,
  now: Date,
): Promise<boolean> {
  const cycles = phase.status.totalProgramCycles
  return cycles > 0 && blockFinished(await repo.listCountedWorkouts(userId, programId, { before: phase.openSince }), cycles, now)
}
