import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, todayInTz, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { resolveHrProfile, hasHrSource } from '@trainingai/shared/health/hr-profile'
import { withNoStore } from '@/lib/api/no-store'

// Per-day time-in-HR-zone over a local-date range, reconcile-on-read cached (daily_zone_minutes).
// The zone profile is the canonical /api/hr-profile derivation (fixed 28-day RHR window), so the
// range view and the per-workout view use identical zones. Today is always recomputed (partial day).
async function getHandler(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:zone-minutes`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  const tz = session.user?.timezone ?? DEFAULT_TZ
  const today = todayInTz(tz)
  const toParam = req.nextUrl.searchParams.get('to')
  const fromParam = req.nextUrl.searchParams.get('from')
  // Q-453's sibling: the same `?? default` shape, and the same conflation of "absent" with
  // "malformed". A range route makes it worse than the single-date one — a mistyped `from` silently
  // widened the window to 30 days and answered as if that was what was asked for.
  const to = toParam ? normalizeDateParamIso(toParam) : today
  const from = fromParam
    ? normalizeDateParamIso(fromParam)
    : shiftDateStr(today, -29) // default: last 30 days
  if (!to || !from) return NextResponse.json({ error: 'Invalid date' }, { status: 400 })

  const repo = await getRepository()
  const profile = await resolveHrProfile(repo, userId, tz)
  const days = await repo.getZoneMinutesRange(userId, from, to, tz, profile)

  return NextResponse.json(
    // #2337: zero seconds per day mean "none recorded" only when something records HR at all.
    { from, to, profile, days, hasHrSource: hasHrSource(profile) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export const GET = withNoStore(getHandler)
