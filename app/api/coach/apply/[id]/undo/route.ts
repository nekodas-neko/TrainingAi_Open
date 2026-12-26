import { NextResponse } from 'next/server'
import { and, eq, gt } from 'drizzle-orm'
import { auth } from '@/auth'
import { getDb, ensureSchema } from '@/lib/data/postgres/client'
import * as s from '@/lib/data/postgres/schema'
import { rateLimit } from '@/lib/rate-limit'
import { undoCoachChange } from '@/lib/coach/apply'
import { TRAINED_SINCE_UNDO, undoRefusalText } from '@/lib/coach/undo-answer'
import { UNDO_REFUSALS } from '@/lib/coach/domains/types'
import { errorLog } from '@trainingai/shared/logger'
import { reportServerError } from '@/lib/observability'
import { invalidUuidResponse } from '@/lib/api/route-errors'

/**
 * Undo a change AI Coach applied.
 *
 * The window is **until the next workout started after the change**, not a clock (owner decision).
 * A time-based window is arbitrary — an hour is too short if you applied it at night, too long if
 * you trained ten minutes later. What actually matters is whether the change has already shaped a
 * session: once it has, reversing it would silently disagree with a workout you have already done.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!rateLimit(`${userId}:coach-undo`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId

  try {
    await ensureSchema()
    const db = getDb()

    const [record] = await db
      .select({ appliedAt: s.coachChanges.appliedAt, undoneAt: s.coachChanges.undoneAt })
      .from(s.coachChanges)
      .where(and(eq(s.coachChanges.id, id), eq(s.coachChanges.userId, userId)))
      .limit(1)
    if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (record.undoneAt) return NextResponse.json({ error: 'Already undone' }, { status: 400 })

    const [trained] = await db
      .select({ id: s.workoutSessions.id })
      .from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), gt(s.workoutSessions.startedAt, record.appliedAt)))
      .limit(1)
    if (trained) {
      return NextResponse.json({ error: TRAINED_SINCE_UNDO }, { status: 409 })
    }

    const result = await undoCoachChange(db, userId, id)
    if (!result.ok) {
      const error = undoRefusalText(result)
      if (result.reason === 'not_found') return NextResponse.json({ error }, { status: 404 })
      // 409, the same as apply: the request was well-formed, the target moved.
      if (result.reason === 'stale') return NextResponse.json({ error, drift: result.drift }, { status: 409 })
      // Nothing was undone; the same request can be sent again.
      if (result.reason === 'busy') return NextResponse.json({ error, busy: true }, { status: 409 })
      if (result.reason !== 'invalid') {
        result satisfies never
        return NextResponse.json({ error }, { status: 400 })
      }
      // #5123: one that can never work is a 409 with no `busy`, which every build closes the row on.
      return NextResponse.json({ error }, { status: UNDO_REFUSALS[result.refusal] === 'never' ? 409 : 400 })
    }

    // No cache invalidation here: the client cache groups are a no-op on the server. The client sites
    // that get this OK clear the caches through `invalidateCoachChange`.
    return NextResponse.json({ summary: result.summary })
  } catch (error) {
    errorLog(error, 'API /coach/apply/undo')
    reportServerError(error, { userId: userId, url: '/api/coach/apply/[id]/undo' })
    return NextResponse.json({ error: 'Undo failed' }, { status: 500 })
  }
}
