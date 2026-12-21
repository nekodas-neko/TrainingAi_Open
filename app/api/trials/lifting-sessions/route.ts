import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, toAestDay, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { buildExercise1rmBaseline, sessionMean1RmPct } from '@trainingai/shared/health/correlation'
import { liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { mean, roundTo } from '@trainingai/shared/stats'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 400
const DEFAULT_DAYS = 180
const query = z.object({ days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS) }).strict()
/** Per-set heart-rate rows read for the window, newest included (the read is oldest-first and bounded). */
const SET_HR_LIMIT = 20_000

/**
 * The read behind the readiness-and-lifts and time-of-day trials (#4738): each completed lifting session in
 * the window with its start, its local day, that morning's readiness (the app's own composite on the current
 * scale, null when the day has none), its mean percent against the person's own one-rep-max baseline
 * (`sessionMean1RmPct` over `buildExercise1rmBaseline` of the same window, as Trends reads it) and the mean of
 * its sets' average heart rate where `set_hr_stats` has any. Grouping and the floor are the phone's. Read-only;
 * the owner is the session's user, never a parameter; `days` is capped at 400. `endedAt` is the completion time (#4804); `sessionId` and `pausedSec` (#4816) let a Trial match by program session id and take active time.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-lifting-sessions:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid days' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const fromDay = shiftDateStr(today, -days)
    const from = dateStrMidnightInTz(fromDay, tz)
    const repo = await getRepository()
    const [sessions, derived, setHr] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from),
      repo.getOuraDailyDerived(userId, fromDay, today),
      repo.getSetHrStatsSince(userId, from, SET_HR_LIMIT),
    ])
    const readiness = liveReadinessByDayOnCurrentScale(derived)
    const baseline = buildExercise1rmBaseline(sessions)
    const hrBySession = new Map<string, number[]>()
    for (const row of setHr) {
      if (row.avgBpm == null || !Number.isFinite(row.avgBpm) || row.avgBpm <= 0) continue
      const list = hrBySession.get(row.workoutSessionId) ?? []
      list.push(row.avgBpm)
      hrBySession.set(row.workoutSessionId, list)
    }
    const out = sessions
      .filter((ws) => ws.completedAt && ws.exercises.length > 0)
      .map((ws) => {
        const date = toAestDay(ws.startedAt, tz)
        const pct = sessionMean1RmPct(ws, baseline)
        const hr = mean(hrBySession.get(ws.id) ?? [])
        return {
          startedAt: ws.startedAt.toISOString(),
          // When the session was finished (#4804): the late-sessions Trial needs the end, not the start.
          endedAt: ws.completedAt ? ws.completedAt.toISOString() : null,
          // The program session this workout was (#4816), by id; null once that session row is gone. The pause is the
          // whole seconds the workout was paused, so a phone can take the same active time the Time Audit does.
          sessionId: ws.sessionId ?? null,
          pausedSec: typeof ws.pausedSec === 'number' && Number.isFinite(ws.pausedSec) ? ws.pausedSec : null,
          date,
          readiness: readiness.get(date) ?? null,
          strengthPct: pct === null ? null : roundTo(pct, 1),
          avgSetHr: hr === null ? null : roundTo(hr, 1),
        }
      })
    return NextResponse.json({ sessions: out }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/lifting-sessions' })
    return NextResponse.json({ error: 'Could not load your sessions' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
