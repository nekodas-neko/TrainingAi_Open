import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { usualFoods, usualMeals } from '@trainingai/shared/nutrition/usual-foods'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 60
const query = z.object({ days: z.coerce.number().int().min(7).max(MAX_DAYS).default(MAX_DAYS) }).strict()

/**
 * The read behind the Foods for the gap Trial (#4821): for each food the person logs, the median quantity they logged
 * it at over the last `days` local days (today included), and how many times; and for each saved meal, the median
 * protein of the times it was eaten. The phone's nutrition store holds only the days that were opened, so it cannot
 * give a usual portion over 60 days; this can.
 *
 * Foods merge by `foodItemIdentityKey` and the median is `median` from `stats.ts` (`usualFoods`, `usualMeals`). Deleted
 * logs, merged-away foods and deleted saved meals are left out in the query, which is scoped to the session's user in
 * SQL. Only one line per food and per saved meal leaves the server (name, brand, serving, usual portion, protein and a
 * log count): never a log, a time, a meal type or an id. The owner is the session's user; `days` is 7 to 60.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-usual-foods:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'days must be a whole number from 7 to 60' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const to = todayInTz(tz)
    const from = shiftDateStr(to, -(days - 1))
    const repo = await getRepository()
    const rows = await repo.usualFoodLogs(userId, from, to)
    return NextResponse.json({ from, to, foods: usualFoods(rows.foods), meals: usualMeals(rows.meals) }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/usual-foods' })
    return NextResponse.json({ error: 'Could not load your usual foods' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
