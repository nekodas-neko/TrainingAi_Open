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
const MIN_DAYS = 7
const MAX_DAYS = 120
const DEFAULT_DAYS = 56
const query = z.object({ days: z.coerce.number().int().min(MIN_DAYS).max(MAX_DAYS).default(DEFAULT_DAYS) }).strict()

/**
 * The read behind Program follow-through (#4796): the signed-in account's own finished workouts of the last `days`
 * days (7 to 120), each as the local day it finished on, the id of the program it belongs to and the id of the
 * program session it was. Ids and a date only: no exercise, set, load, heart rate or any other health value. The
 * owner is the session's user and is checked on both tables in SQL; there is no id parameter at all, and a
 * trainer cannot reach this (it never takes anyone else's account). Read-only.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-program-sessions:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid days' }, { status: 400, headers: NO_STORE })
    const { days } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const from = dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -days), tz)
    const repo = await getRepository()
    const rows = await repo.listFinishedSessionsByProgram(userId, from)
    const sessions = rows.map((r) => ({
      date: toAestDay(r.completedAt, tz),
      programId: r.programId,
      programSessionId: r.programSessionId,
    }))
    return NextResponse.json({ sessions }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/program-sessions' })
    return NextResponse.json({ error: 'Could not load your sessions' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
