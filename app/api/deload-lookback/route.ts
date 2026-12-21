import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, toAestDay, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { isEstimatedOneRm } from '@trainingai/shared/1rm'
import { strengthLiftForName } from '@trainingai/shared/health/strength-standards'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
/** How far back the look-back reads: a year of sessions, so a few deloads are in reach. */
const LOOKBACK_DAYS = 400

/**
 * The deload look-back trial's one read (#4734): each logged session's local day and whether it was a
 * deload (the stored session phase is `deload`, or the early-deload flag is set; a testing phase is not
 * one), and the estimated one-rep max of each main-lift log from the sessions that were not. Read-only.
 * A log with no real estimate (zero, from a deloaded exercise) is left out here, by `isEstimatedOneRm`.
 * The owner is the session's user, never a parameter.
 */
async function handleGet() {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`deload-lookback:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const from = dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -LOOKBACK_DAYS), tz)
    const repo = await getRepository()
    const all = await repo.getWorkoutSessionsFrom(userId, from)
    const sessions: { date: string; deload: boolean; early: boolean }[] = []
    const lifts: { date: string; exerciseName: string; estimated1rm: number }[] = []
    for (const ws of all) {
      if (ws.exercises.length === 0) continue
      const date = toAestDay(ws.startedAt, tz)
      const deload = ws.isEarlyDeload || ws.phaseType === 'deload'
      sessions.push({ date, deload, early: ws.isEarlyDeload })
      if (deload) continue
      for (const ex of ws.exercises) {
        if (!strengthLiftForName(ex.exerciseName) || !isEstimatedOneRm(ex.estimated1rm)) continue
        lifts.push({ date, exerciseName: ex.exerciseName, estimated1rm: ex.estimated1rm })
      }
    }
    return NextResponse.json({ sessions, lifts }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/deload-lookback' })
    return NextResponse.json({ error: 'Could not load your sessions' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
