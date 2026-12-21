import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { nutrientDays, slotAverages } from '@trainingai/shared/nutrition/nutrient-days'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 30
const query = z.object({ days: z.coerce.number().int().min(7).max(MAX_DAYS).default(MAX_DAYS) }).strict()

/**
 * The read behind the other-nutrients-by-day and calories-by-meal-slot trials (#4913): over the last `days` local days
 * ending yesterday (today is still being logged), per day the person's own sums of fibre, sugar, sodium and saturated
 * fat with how many logs had a value, and per meal slot the average calories over the days that slot was logged.
 * A nutrient no logged food had a value for is `null`, never 0. Live logs only. Only per-day and per-slot totals leave
 * the server: never a log, a time, a food or an id. The owner is the session's user; `days` is 7 to 30.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-nutrient-days:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'days must be a whole number from 7 to 30' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const to = shiftDateStr(todayInTz(tz), -1)
    const from = shiftDateStr(to, -(days - 1))
    const dates = Array.from({ length: days }, (_, i) => shiftDateStr(from, i))
    const repo = await getRepository()
    const read = await repo.nutrientDaysAndSlots(userId, from, to)
    return NextResponse.json(
      { from, to, days: nutrientDays(read.days, dates), slots: slotAverages(read.slots) },
      { headers: NO_STORE },
    )
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/nutrient-days' })
    return NextResponse.json({ error: 'Could not load your nutrients' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
