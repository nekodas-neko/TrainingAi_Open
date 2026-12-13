import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { invalidUuidResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * Every refusal is this one response: no friendship, a pending or declined one, an unknown id and
 * the viewer's own id must be indistinguishable, or the caller learns who exists and who has asked
 * whom.
 */
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })

/**
 * The only fields that leave. A name, the app's stored best estimated 1RM and the day it was set:
 * no sets, reps, bodyweight, notes, workouts or ids. `.strict()` so a field added to the record
 * later cannot slip into the answer unnoticed.
 */
const responseSchema = z
  .object({
    lifts: z.array(
      z
        .object({
          exerciseName: z.string(),
          estimated1rm: z.number().finite(),
          achievedAt: z.iso.datetime(),
        })
        .strict(),
    ),
  })
  .strict()

/**
 * A friend's best lifts, for the lift comparison trial. **`[id]` is the friend's USER id** (the one
 * `/api/profile/[userId]` takes; Next requires one slug name per level under `friends/`), and it
 * answers only while an accepted friendship joins the two, in either direction.
 *
 * The estimate is the stored `personal_records` value, never recomputed. The phone intersects the list
 * with its own records; the server never sees the viewer's lifts.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const viewerId = session?.user?.id
  if (!viewerId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId

  // Keyed on the viewer and applied before any lookup, so probing ids costs the prober.
  if (!rateLimit(`friend-lifts:${viewerId}`, 30, 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
  }

  try {
    const repo = await getRepositoryAsync()
    if (id === viewerId) return notFound()
    // `getFriendIds` is the accepted friendships the viewer is one end of, in either direction.
    const friendIds = await repo.getFriendIds(viewerId)
    if (!friendIds.includes(id)) return notFound()

    const records = await repo.listPersonalRecordsDated(id)
    const body = responseSchema.parse({
      lifts: records
        .filter(r => r.exerciseName.trim() !== '' && Number.isFinite(r.estimated1rm) && r.estimated1rm > 0)
        .map(r => ({
          exerciseName: r.exerciseName,
          estimated1rm: r.estimated1rm,
          achievedAt: r.achievedAt.toISOString(),
        })),
    })
    return NextResponse.json(body, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId: viewerId, url: '/api/friends/[id]/lifts' })
    return NextResponse.json({ error: 'Could not load those lifts' }, { status: 500, headers: NO_STORE })
  }
}
