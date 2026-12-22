import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getDb, ensureSchema } from '@/lib/data/postgres/client'
import { rateLimit } from '@/lib/rate-limit'
import { CoachPatchSchema, hasUniqueChangeIds } from '@/lib/coach/patch'
import { applyCoachPatch } from '@/lib/coach/apply'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { errorLog } from '@trainingai/shared/logger'
import { reportServerError } from '@/lib/observability'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'

// A patch of at most 8 changes plus up to 8 accepted ids. 256 KB is far past any real patch.
const MAX_BODY_BYTES = 256 * 1024

const COACH_BUSY_MESSAGE = 'Another change to this is still saving. Nothing was changed; try again in a moment.'

const BodySchema = z.object({
  patch: CoachPatchSchema,
  /** Only these change ids are written. The rest of the patch is recorded but not applied — what
   *  the assistant suggested is part of the history, not just what was taken. */
  acceptedChangeIds: z.array(z.string().min(1)).min(1).max(8),
}).strict()

/**
 * The only place AI Coach writes. The chat route never does.
 *
 * Zod-whitelisted at the boundary rather than passing a request body into `.set()` — `userId` and
 * timestamps are settable column keys and a TypeScript `Omit<>` is compile-time only.
 */
export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!rateLimit(`${userId}:coach-apply`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const parsed = BodySchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  if (!hasUniqueChangeIds(parsed.data.patch)) {
    return NextResponse.json({ error: 'Duplicate change ids' }, { status: 400 })
  }
  // #3896 step 5: a lift preference also rewrites stored plans, so it gets its own, tighter limit on
  // top of the route's. Born with the domain.
  if (parsed.data.patch.domain === 'lift_preference' && !rateLimit(`${userId}:coach-apply-lift-preference`, 10, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  try {
    await ensureSchema()
    const result = await applyCoachPatch(
      getDb(),
      userId,
      parsed.data.patch,
      parsed.data.acceptedChangeIds,
      todayInTz(session.user?.timezone ?? DEFAULT_TZ),
      session.user?.timezone ?? DEFAULT_TZ,
    )

    if (!result.ok) {
      if (result.reason === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 })
      if (result.reason === 'stale') {
        // 409, not 400: the request was well-formed, the world moved. The widget renders this as
        // "out of date — ask again" rather than a generic failure.
        return NextResponse.json({ error: 'This suggestion is out of date', drift: result.drift }, { status: 409 })
      }
      if (result.reason === 'busy') {
        // 409 with its own sentence, not the `stale` one: nothing is out of date, another save held the
        // lift for longer than the wait and nothing was written. The same request can be sent again.
        return NextResponse.json({ error: result.detail ?? COACH_BUSY_MESSAGE, busy: true }, { status: 409 })
      }
      return NextResponse.json({ error: result.detail }, { status: 400 })
    }

    // No cache invalidation here: the client cache groups are a no-op on the server. The client sites
    // that get this OK clear the caches through `invalidateCoachChange`.
    return NextResponse.json({ changeId: result.changeId, summary: result.summary })
  } catch (error) {
    errorLog(error, 'API /coach/apply')
    // A failure here rolled the whole apply back (the write and its record are one transaction, #4411), but the
    // answer may not have reached the phone, which then asks the preview. It must be seen.
    reportServerError(error, { userId, url: '/api/coach/apply' })
    return NextResponse.json({ error: 'Apply failed' }, { status: 500 })
  }
}
