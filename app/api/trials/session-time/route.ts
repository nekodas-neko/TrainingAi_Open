import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { sessionTimeRollup } from '@trainingai/shared/workout/session-time-rollup'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
/** The window the latest sessions are taken from. A person who has not lifted in a year has no recent sessions to show. */
const WINDOW_DAYS = 365
const MAX_SESSIONS = 30
const DEFAULT_SESSIONS = 20
const query = z.object({ sessions: z.coerce.number().int().min(1).max(MAX_SESSIONS).default(DEFAULT_SESSIONS) }).strict()

/**
 * The read behind the where-the-session-time-goes trial (#4767): for the person's latest completed lifting
 * sessions, each one's total, under-load, between-sets, between-exercises and other minutes, and for each lift the
 * median logged rest beside the median planned rest. It is the admin Time Audit's arithmetic (`decomposeSessions`,
 * `robustStats`) and the rest plan `restAdherenceSets` chooses, run for the signed-in person only and returned
 * already rolled up: no set row leaves the server. A session with a runaway set or rest timer is left out and counted.
 * Read-only; the owner is the session's user, never a parameter; the window is the last 365 days and `sessions` is
 * capped at 30.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-session-time:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid sessions' }, { status: 400, headers: NO_STORE })
    const { sessions } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const from = dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -WINDOW_DAYS), tz)
    const repo = await getRepository()
    const [workouts, styles] = await Promise.all([repo.getWorkoutSessionsFrom(userId, from), repo.listProgressionStyles(userId)])
    const restSecByStyleSet = new Map<string, number>()
    for (const style of styles) for (const s of style.sets) restSecByStyleSet.set(`${style.id}:${s.setNumber}`, s.restSec)
    return NextResponse.json(sessionTimeRollup(workouts, restSecByStyleSet, tz, sessions), { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/session-time' })
    return NextResponse.json({ error: 'Could not load your sessions' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
