import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { PostgresWorkoutRepository } from '@/lib/data/postgres/adapter'
import { newBlockDue, readProgramPhaseNow } from '@trainingai/shared/workout/program-phase-now'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { withNoStore } from '@/lib/api/no-store'

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const repo = await getRepository()
  const cacheHeaders = { headers: { "Cache-Control": "private, no-store" } }

  const program = await repo.getActiveProgram(userId)
  if (!program) return NextResponse.json({ mode: null, programName: null }, cacheHeaders)

  // #5196: the phase of the session up next, as the workout screen shows it.
  // The anchor is read first: one that moves while the phase is worked out makes the tap be refused.
  const anchor = program.phaseMode === 'automatic' ? await repo.getCycleAnchor(userId, program.id) : null
  const now = await readProgramPhaseNow(repo, userId, program, session.user.timezone ?? DEFAULT_TZ)
  if (now) {
    const { status } = now
    return NextResponse.json({
      mode: 'cycle',
      cycleCurrent: Math.min(status.completedCycles + 1, status.totalProgramCycles),
      cycleTotal: status.totalProgramCycles,
      phaseName: status.phase.name,
      blockComplete: status.blockComplete,
      programName: program.name,
      // For the Deload preview Trial: the position in sessions, and how many make a cycle. Older phones ignore the second.
      sessionsCount: now.sessionsCounted,
      sessionsPerCycle: now.sessionsPerCycle,
      // #5196: present only while a new block can be started. A phone shows its button for this alone.
      ...(await newBlockDue(repo, userId, program.id, now, new Date())
        ? { newBlock: { programId: program.id, anchor, phaseName: now.firstPhaseName } }
        : {}),
    }, cacheHeaders)
  }

  const sessionIds = program.sessions.map(s => s.id)
  const firstDate = await (repo as PostgresWorkoutRepository)
    .getFirstWorkoutDateForProgram(userId, sessionIds)

  if (!firstDate) return NextResponse.json({ mode: null, programName: program.name }, cacheHeaders)

  const weeksRunning = Math.floor((Date.now() - firstDate.getTime()) / (7 * 24 * 60 * 60 * 1000))
  return NextResponse.json({ mode: 'tenure', weeksRunning, programName: program.name }, cacheHeaders)
}

export const GET = withNoStore(getHandler)
