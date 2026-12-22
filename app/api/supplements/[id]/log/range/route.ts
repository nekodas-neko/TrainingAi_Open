import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { withRouteErrors, invalidUuidResponse } from '@/lib/api/route-errors'
import { normalizeDateParamIso } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'

/** The widest range one read may ask for; a readback needs a day, a screen of history a few weeks. */
const MAX_RANGE_DAYS = 366

// Both separators, as every date param here: the client fills them from `localDateString()`.
// The regex bounds the shape; `normalizeDateParamIso` rejects `2026-02-31` and answers the dash form
// `supplement_logs.log_date` is keyed by.
const RangeQuerySchema = z.object({
  from: z.string().regex(/^\d{4}[-/]\d{2}[-/]\d{2}$/),
  to: z.string().regex(/^\d{4}[-/]\d{2}[-/]\d{2}$/),
}).strict()

const DAY_MS = 86_400_000

/**
 * #4339 — one supplement's log rows for `from`..`to` (local dates, inclusive), tombstones included, so
 * the phone can confirm an edited or a deleted past dose without downloading the sync delta. A
 * supplement that is not the caller's answers 404, same as an unknown one.
 */
async function getHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  if (!rateLimit(`supplement-range-read:${userId}`, 120, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const parsed = RangeQuerySchema.safeParse({
    from: req.nextUrl.searchParams.get('from') ?? '',
    to: req.nextUrl.searchParams.get('to') ?? '',
  })
  const from = parsed.success ? normalizeDateParamIso(parsed.data.from) : null
  const to = parsed.success ? normalizeDateParamIso(parsed.data.to) : null
  if (!from || !to) return NextResponse.json({ error: 'Invalid date' }, { status: 400 })
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS
  if (days < 0 || days > MAX_RANGE_DAYS) return NextResponse.json({ error: 'Invalid range' }, { status: 400 })
  const repo = await getRepository()
  return withRouteErrors(async () => {
    const logs = await repo.listSupplementLogsInRange(userId, id, from, to)
    return NextResponse.json({ logs }, { headers: { 'Cache-Control': 'private, no-store' } })
  })
}

export const GET = withNoStore(getHandler)
