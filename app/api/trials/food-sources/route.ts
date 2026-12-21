import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { foodSources } from '@trainingai/shared/nutrition/food-sources'
import { foodLoggingCoverage } from '@/lib/nutrition/logging-completeness'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 30
const query = z.object({ days: z.coerce.number().int().min(7).max(MAX_DAYS).default(MAX_DAYS) }).strict()

/**
 * The read behind the where-your-protein-comes-from trial (#4782): the top foods by grams of protein and of fibre
 * over the last `days` local days ending yesterday (today is still being logged, as in `/api/nutrition/counted-days`),
 * each with its share of the total, and how many of those days were counted. Only days marked complete count (`foodLoggingCoverage`, the rule
 * `/api/nutrition/counted-days` uses), so a day logged in part is not in it.
 *
 * Foods merge by `foodItemIdentityKey` and grams are per-serving grams times the summed `quantity_multiplier`
 * (`foodSources`). Deleted logs are left out in the query. Only totals per food leave the server (name, brand, grams,
 * share and a log count): never a log, a time, a meal or an id. The owner is the session's user; `days` is 7 to 30.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-food-sources:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'days must be a whole number from 7 to 30' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const yesterday = shiftDateStr(todayInTz(tz), -1)
    const from = shiftDateStr(yesterday, -(days - 1))
    const repo = await getRepository()
    // Only days marked complete count, by the rule counted days use: the evening check-in mark or meal-level completeness.
    const checkins = await repo.listDayCheckins(userId, from, yesterday, 'evening')
    const { complete } = await foodLoggingCoverage(
      repo, userId, from, yesterday,
      checkins.filter(c => c.foodLoggingCompletedAt != null).map(c => c.logDate),
    )
    const totals = await repo.foodItemTotals(userId, from, yesterday, [...complete].filter(d => d >= from && d <= yesterday))
    const result = foodSources(totals.items, totals.days)
    return NextResponse.json({ from, to: yesterday, ...result }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/food-sources' })
    return NextResponse.json({ error: 'Could not load your food sources' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
