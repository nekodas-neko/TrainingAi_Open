import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { invalidUuidResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'


/**
 * Every refusal is this one response: no friendship, a pending one, an unknown id and
 * the viewer's own id must be indistinguishable, or the caller learns who exists and who has asked
 * whom.
 */
const noStoreNotFound = () => noStoreJson({ error: 'Not found' }, { status: 404 })

/**
 * The only fields that leave. A name, the app's stored best estimated 1RM, the day it was set and
 * `exerciseId`: no sets, reps, bodyweight, notes or workouts. `exerciseId` is the shared exercise
 * library id (the library is global, so it names an exercise, not an account) and is null when the
 * friend's exercise is one they added themselves or has no library row. No other id leaves.
 * `.strict()` so a field added to the record later cannot slip into the answer unnoticed.
 */
const responseSchema = z
  .object({
    lifts: z.array(
      z
        .object({
          exerciseId: z.uuid().nullable(),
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
async function handleGet(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const viewerId = session?.user?.id
  if (!viewerId) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(viewerId)

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return noStore(badId)

  // Keyed on the viewer and applied before any lookup, so probing ids costs the prober.
  if (!rateLimit(`friend-lifts:${viewerId}`, 30, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  try {
    const repo = await getRepositoryAsync()
    if (id === viewerId) return noStoreNotFound()
    // `getFriendIds` is the accepted friendships the viewer is one end of, in either direction.
    const friendIds = await repo.getFriendIds(viewerId)
    if (!friendIds.includes(id)) return noStoreNotFound()

    const records = await repo.listPersonalRecordsDated(id)
    const body = responseSchema.parse({
      lifts: records
        .filter(r => r.exerciseName.trim() !== '' && Number.isFinite(r.estimated1rm) && r.estimated1rm > 0)
        .map(r => ({
          exerciseId: r.libraryEntryIsCustom ? null : (r.exerciseId ?? null),
          exerciseName: r.exerciseName,
          estimated1rm: r.estimated1rm,
          achievedAt: r.achievedAt.toISOString(),
        })),
    })
    return noStoreJson(body)
  } catch (e: unknown) {
    reportServerError(e, { userId: viewerId, url: '/api/friends/[id]/lifts' })
    return noStoreJson({ error: 'Could not load those lifts' }, { status: 500 })
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends/[id]/lifts', handleGet))
