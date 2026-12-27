import { NextRequest } from 'next/server'
import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson } from '@/lib/api/no-store'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { requireAdmin, adminErrorResponse } from '@/lib/admin'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { rederiveStylelessOneRm } from '@/lib/workout/rederive-styleless-one-rm'

/**
 * Re-derive the stored 1RMs of styleless working sets without the AMRAP discount (issue 2357,
 * owner-signed 2026-10-06). The work is `rederiveStylelessOneRm`
 * (`lib/workout/rederive-styleless-one-rm.ts`), shared with the agent key's
 * `rederive-styleless-one-rm` job; this route is the admin-session door to it.
 *
 * Admin-only, POST because it writes, `dryRun` unless `dryRun=false`, the caller's own logs only.
 * It overwrites stored 1RMs: a verified snapshot first (docs/admin-actions.md section 11).
 */
async function handlePost(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(userId)
  try {
    await requireAdmin(userId, session.user?.isAdmin)
  } catch (err) {
    return noStore(adminErrorResponse(err))
  }
  if (!rateLimit(`${userId}:rederive-styleless-one-rm`, 4, 60_000)) {
    return noStoreJson({ error: 'Too many requests' }, { status: 429 })
  }

  const raw = req.nextUrl.searchParams.get('dryRun')
  if (raw != null && raw !== 'true' && raw !== 'false') {
    return noStoreJson({ error: '`dryRun` must be true or false' }, { status: 400 })
  }
  const dryRun = raw !== 'false'
  const tz = session.user?.timezone ?? DEFAULT_TZ

  const repo = await getRepository()
  const result = await rederiveStylelessOneRm({ repo, userId, tz, dryRun })
  if (!result.ok) return noStoreJson({ error: result.error }, { status: 409 })
  return noStoreJson(result.report)
}

export const POST = withFaultAnswers('/api/admin/rederive-styleless-one-rm', handlePost)
