import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, toAestDay, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 60
const DEFAULT_DAYS = 30
/** How far before the start and after the end a food still counts as "the last food" or "the next food". */
const FOOD_LOOK_MS = 12 * 3_600_000
/** The stretch after the end whose protein is summed. */
const PROTEIN_AFTER_MS = 3 * 3_600_000
/** Spans asked of the database at once (its own cap is 62). */
const MAX_SESSIONS = 62
const query = z.object({ days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS) }).strict()

/**
 * The read behind the meals-around-training trial (#4804): for each completed lifting session of the last `days`
 * days, its start and end and the food eaten around it, already rolled up in the database: minutes from the last
 * food to the start, minutes from the end to the next food (each within 12 hours, else null), the protein eaten in
 * the 3 hours after the end and how many foods in the whole stretch were backfilled. No food row, name or time
 * leaves the server, only these totals per session. The eaten time is `food_logs.logged_at` as `resolveEatenAt`
 * set it, never when the row was made; a backfilled food is counted so the phone can leave the session out and
 * say so. Whether the day is one the person logged completely is not read here: the phone has that from
 * `/api/nutrition/counted-days`. Read-only; the owner is the session's user, never a parameter; `days` is capped
 * at 60 and at most the 62 latest sessions are answered.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-meal-sessions:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid days' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const from = dateStrMidnightInTz(shiftDateStr(today, -days), tz)
    const repo = await getRepository()
    const all = await repo.getWorkoutSessionsFrom(userId, from)
    const done = all
      .filter((ws) => ws.completedAt && ws.exercises.length > 0 && ws.completedAt.getTime() >= ws.startedAt.getTime())
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
      .slice(-MAX_SESSIONS)
    const food = await repo.foodAroundSessions(
      userId,
      done.map((ws) => ({ startedAt: ws.startedAt, endedAt: ws.completedAt as Date })),
      tz,
      FOOD_LOOK_MS,
      PROTEIN_AFTER_MS,
    )
    const sessions = done.map((ws, i) => ({
      date: toAestDay(ws.startedAt, tz),
      startedAt: ws.startedAt.toISOString(),
      endedAt: (ws.completedAt as Date).toISOString(),
      minutesSinceFood: food[i].minutesSinceFood,
      minutesToFood: food[i].minutesToFood,
      proteinAfterG: Math.round(food[i].proteinAfterG * 10) / 10,
      foodsAfter: food[i].foodsAfter,
      backfilled: food[i].backfilled,
    }))
    return NextResponse.json({ sessions }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/meal-sessions' })
    return NextResponse.json({ error: 'Could not load your sessions' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
