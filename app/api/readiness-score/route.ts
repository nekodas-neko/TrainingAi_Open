import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { getRepository } from '@/lib/data'
import { reportServerError } from '@/lib/observability'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { scheduleDailyShadowReadiness } from '@/lib/health/shadow-readiness-service'
import { withNoStore } from '@/lib/api/no-store'
import { settleBodyBatteryDaysSoon } from '@/lib/health/body-battery-settle'

// The payload type is re-exported because ten call sites already import it from this route path.
// It is defined in the shared module alongside the builder. Deliberately not enumerated here — the
// list this replaced named four sites, claimed there were five, and one of the four
// (`readiness-card.tsx`) had since been deleted.
export type { ReadinessScoreResponse } from '@/lib/health/readiness-payload'

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:readiness-score`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  try {
    const tz = session.user?.timezone ?? DEFAULT_TZ
    const payload = await buildReadinessPayload(userId, tz)
    // #2377: the shadow readiness model, scored beside the live one and shown nowhere. Detached and
    // throttled: it cannot fail, slow or change this response, and it writes only its own table.
    scheduleDailyShadowReadiness(userId, tz)
    // #3925: and finished Body Battery days, behind the read like the Activity score's.
    void getRepository().then(repo => settleBodyBatteryDaysSoon(repo, userId, tz))
      .catch(err => reportServerError(err, { userId, url: '/api/body-battery#store' }))
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (err) {
    // Same silent 500 as /api/body-battery on 2026-08-03 — see the note there.
    reportServerError(err, { userId, url: '/api/readiness-score' })
    return NextResponse.json({ error: 'Readiness score unavailable' }, { status: 500 })
  }
}

export const GET = withNoStore(getHandler)
