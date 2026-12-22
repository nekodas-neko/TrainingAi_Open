import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_DAYS = 60
const DEFAULT_DAYS = 30
const query = z.object({ days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS) }).strict()

/**
 * The read behind the eating-window trial (#4767): for each diary day of the last `days` days, the first and
 * last time food was eaten, how many meals that is and how many of them were backfilled.
 *
 * The times are `food_logs.logged_at`, the eaten time the server resolves through `resolveEatenAt` when a log is
 * written (Q-413), never when the row was made. A day is the log's own `date`, which for a resolved row is the
 * local day of its eaten time, so a snack at 00:30 belongs to the day it was eaten on. A meal is backfilled when
 * its eaten time or its last write falls on another local day than its diary day (`eatingWindowDays`); the phone
 * leaves such a day out and counts it. Whether a day's log is complete is not read here: the phone already has
 * that from `/api/nutrition/counted-days`. Read-only; the owner is the session's user; `days` is capped at 60.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-eating-window:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid days' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -days)
    const repo = await getRepository()
    const rows = await repo.eatingWindowDays(userId, from, today, tz)
    return NextResponse.json({
      days: rows.map((r) => ({
        date: r.date,
        firstAt: r.firstAt.toISOString(),
        lastAt: r.lastAt.toISOString(),
        meals: r.meals,
        backfilled: r.backfilled,
      })),
    }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/eating-window' })
    return NextResponse.json({ error: 'Could not load your meal times' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
