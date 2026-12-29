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
 * while the one up next is under way the phase would read a step ahead and go back when it is finished.
 * The counts from before it started give the phase it started on, the one stored on it.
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

/** #5196: how long a session may go untrained, while others are, before it is taken as dropped. */
const DROPPED_AFTER_MS = 28 * 86_400_000

/**
 * #5196: whether every session being trained has done all of the block's cycles. A session counts unless it
 * has no counted workout in this block, or its last is more than 28 days older than the newest one (dropped,
 * not behind). Measured against that workout and not today, so a break changes nothing.
 */
export function blockFinished(
  workouts: { sessionId: string; startedAt: Date }[],
  blockCycles: number,
): boolean {
  if (blockCycles <= 0) return false
  const done = new Map<string, { count: number; last: number }>()
  let newest = 0
  for (const { sessionId, startedAt } of workouts) {
    const at = startedAt.getTime()
    const sofar = done.get(sessionId)
    done.set(sessionId, { count: (sofar?.count ?? 0) + 1, last: Math.max(sofar?.last ?? 0, at) })
    newest = Math.max(newest, at)
  }
  const counting = [...done.values()].filter(x => newest - x.last <= DROPPED_AFTER_MS)
  return counting.length > 0 && counting.every(x => x.count >= blockCycles)
}

/** #5196: the one answer to "can a new block be started", for the offer and for the write alike. */
export async function newBlockDue(
  repo: Pick<WorkoutRepository, 'listCountedWorkouts'>,
  userId: string,
  programId: string,
  now: ProgramPhaseNow,
): Promise<boolean> {
  const cycles = now.status.totalProgramCycles
  return cycles > 0 && blockFinished(await repo.listCountedWorkouts(userId, programId, { before: now.openSince }), cycles)
}
