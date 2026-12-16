import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { PRE_SESSION_FAR_MIN, PRE_SESSION_NEAR_MIN, PRE_SESSION_WORKOUTS, preSessionFoods } from '@trainingai/shared/nutrition/pre-session-foods'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
/** How far back a workout may be to count: a session not done for this long says nothing about what is eaten now. */
const LOOK_BACK_DAYS = 120
const query = z.object({ sessionId: z.string().uuid() }).strict()

/**
 * The read behind the what-I-ate-before-my-sessions trial (#4833): for the last 5 finished workouts of one program
 * session, the foods logged 1 to 4 hours before the start, merged by `foodItemIdentityKey` and rolled up by
 * `preSessionFoods` (how many workouts each food was eaten before, its median minutes before, its median protein
 * and carbohydrate in the portion eaten), plus how many workouts had nothing logged and how many had only a
 * backfilled meal, whose eaten time is unknown. Only these totals leave the server: never a log, a food row or an id.
 *
 * The owner is the session's user, never a parameter. The program session id only names which of the owner's
 * workouts to read: the workouts are matched on the owner's `user_id` in the query, so another account's id (or
 * one that does not exist) answers like a session never trained, with nothing in it. Deleted logs and workouts
 * are left out in SQL; the window is the last 120 days and at most 5 workouts.
 */
export async function GET(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-pre-session-foods:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    // A repeated key is ambiguous (`Object.fromEntries` would keep the last): refuse it rather than pick one.
    const params = new URL(req.url).searchParams
    const keys = [...params.keys()]
    if (new Set(keys).size !== keys.length || params.getAll('sessionId').length !== 1) {
      return NextResponse.json({ error: 'Invalid sessionId' }, { status: 400, headers: NO_STORE })
    }
    const parsed = query.safeParse(Object.fromEntries(params))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid sessionId' }, { status: 400, headers: NO_STORE })
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const since = dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -LOOK_BACK_DAYS), tz)
    const repo = await getRepository()
    const { workouts, logs } = await repo.foodsBeforeSessions(
      userId, parsed.data.sessionId, since, PRE_SESSION_WORKOUTS, tz, PRE_SESSION_NEAR_MIN * 60_000, PRE_SESSION_FAR_MIN * 60_000,
    )
    return NextResponse.json(preSessionFoods(workouts, logs), { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/pre-session-foods' })
    return NextResponse.json({ error: 'Could not load your foods' }, { status: 500, headers: NO_STORE })
  }
}
