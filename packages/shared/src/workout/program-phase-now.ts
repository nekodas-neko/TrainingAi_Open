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
}

/** `null` for a program that is not automatic or has no phases. `program` is the active one. */
export async function readProgramPhaseNow(
  repo: Pick<WorkoutRepository, 'getProgramPhaseState' | 'getNextSession'>,
  userId: string,
  program: Program,
  tz: string,
): Promise<ProgramPhaseNow | null> {
  if (program.phaseMode !== 'automatic') return null
  const { phases, sessionCounts } = await repo.getProgramPhaseState(userId, program.id)
  if (phases.length === 0) return null
  const next = await repo.getNextSession(userId, tz, program)
  const session = upNextProgramSession(program, next.upNextSessionId)
  const count = session ? sessionCounts.get(session.id) ?? 0 : 0
  const status = resolveSessionPhase({
    program, todayStr: todayInTz(tz), allPhases: phases, thisSessionCount: count, periodization: null,
  }).phaseStatus
  if (!status) return null
  const sessionsPerCycle = Math.max(1, program.sessions.length)
  const ahead = program.sessions.filter(s => (sessionCounts.get(s.id) ?? 0) > count).length
  return { status, sessionsPerCycle, sessionsCounted: count * sessionsPerCycle + Math.min(ahead, sessionsPerCycle - 1) }
}
