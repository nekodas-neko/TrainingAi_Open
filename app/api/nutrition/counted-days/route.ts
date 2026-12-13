import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * Strict, and fed only the `days` parameter below: any other key in the URL is never parsed, so a client
 * that sends one more parameter still reads (an unknown key is dropped, not refused).
 */
const querySchema = z.object({ days: z.coerce.number().int().min(7).max(14) }).strict()

/**
 * The last N local days ending yesterday, then today flagged `isToday` (still being logged, so the
 * reader leaves it out of any weekly figure), each with its counted calories and protein and the time
 * the person marked the day's food log complete. Read-only; the weekly reality check trial reads it.
 *
 * The counting is `countedNutritionByDay`, the one `/api/nutrition/weekly-summary` reads, so the two
 * agree on every day they share. A day with nothing logged and no counted estimate has null figures
 * (a gap, not a zero). The owner is the session's user, never a parameter.
 */
export async function GET(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })

  if (!rateLimit(`nutrition-counted-days:${userId}`, 30, 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
  }

  const parsed = querySchema.safeParse({ days: new URL(req.url).searchParams.get('days') ?? undefined })
  if (!parsed.success) return NextResponse.json({ error: 'days must be a whole number from 7 to 14' }, { status: 400, headers: NO_STORE })
  const { days } = parsed.data

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const today = todayInTz(tz)
  const yesterday = shiftDateStr(today, -1)
  const from = shiftDateStr(yesterday, -(days - 1))

  try {
    const repo = await getRepository()
    const [counted, checkins] = await Promise.all([
      countedNutritionByDay(repo, userId, from, today),
      repo.listDayCheckins(userId, from, today, 'evening'),
    ])
    const completedAt = new Map<string, string>()
    for (const c of checkins) {
      if (c.foodLoggingCompletedAt != null) completedAt.set(c.logDate, new Date(c.foodLoggingCompletedAt).toISOString())
    }
    const rows = Array.from({ length: days + 1 }, (_, i) => shiftDateStr(from, i)).map(date => {
      const isToday = date === today
      const day = counted.get(date)
      return {
        date,
        isToday,
        calories: day ? day.calories : null,
        proteinG: day ? day.proteinG : null,
        foodLoggingCompletedAt: completedAt.get(date) ?? null,
      }
    })
    return NextResponse.json(rows, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/nutrition/counted-days' })
    return NextResponse.json({ error: 'Could not load those days' }, { status: 500, headers: NO_STORE })
  }
}
