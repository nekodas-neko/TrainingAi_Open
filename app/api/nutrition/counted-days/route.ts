import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'
import { foodLoggingCoverage } from '@/lib/nutrition/logging-completeness'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * Fed only the `days` parameter below: the schema is built from that one value, so any other key in the
 * URL is never read and a client that sends one more parameter still gets its answer (it is dropped, not
 * refused). `.strict()` guards the object this route builds, not the URL.
 */
const querySchema = z.object({ days: z.coerce.number().int().min(7).max(56) }).strict()

/**
 * The last N local days ending yesterday, then today flagged `isToday` (still being logged, so the
 * reader leaves it out of any weekly figure), each with its counted calories and protein and whether
 * the day's food log is complete. Read-only; the weekly reality check trial reads it.
 *
 * The counting is `countedNutritionByDay`, the one `/api/nutrition/weekly-summary` reads, so the two
 * agree on every day they share. "Complete" is `foodLoggingCoverage`, the one rule
 * `energy-balance-service` uses: the evening check-in mark or meal-level completeness. A day with nothing
 * logged and no counted estimate has null figures (a gap, not a zero), unless it is confirmed complete with
 * zero intake, which is a logged day at 0. The owner is the session's user, never a parameter.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })

    if (!rateLimit(`nutrition-counted-days:${userId}`, 30, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }

    const parsed = querySchema.safeParse({ days: new URL(req.url).searchParams.get('days') ?? undefined })
    if (!parsed.success) return NextResponse.json({ error: 'days must be a whole number from 7 to 56' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data

    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const yesterday = shiftDateStr(today, -1)
    const from = shiftDateStr(yesterday, -(days - 1))

    const repo = await getRepository()
    const [counted, checkins] = await Promise.all([
      countedNutritionByDay(repo, userId, from, today),
      repo.listDayCheckins(userId, from, today, 'evening'),
    ])
    const { complete, zeroIntake } = await foodLoggingCoverage(
      repo, userId, from, today,
      checkins.filter(c => c.foodLoggingCompletedAt != null).map(c => c.logDate),
    )
    const rows = Array.from({ length: days + 1 }, (_, i) => shiftDateStr(from, i)).map(date => {
      const isToday = date === today
      const day = counted.get(date)
      const confirmedZero = !day && zeroIntake.has(date)
      return {
        date,
        isToday,
        calories: day ? day.calories : confirmedZero ? 0 : null,
        proteinG: day ? day.proteinG : confirmedZero ? 0 : null,
        foodLoggingComplete: complete.has(date),
      }
    })
    return NextResponse.json(rows, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/nutrition/counted-days' })
    return NextResponse.json({ error: 'Could not load those days' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
