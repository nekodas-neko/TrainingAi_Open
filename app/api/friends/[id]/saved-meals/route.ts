import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { invalidUuidResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { sharedMealFromSaved } from '@trainingai/shared/nutrition/label-payload'


/**
 * Every refusal is this one response. A stranger, a pending request, somebody else's friendship and
 * a friend who has not opted in must be indistinguishable: a different body for the last would tell
 * the caller a friend's setting, and for the first would confirm a user exists.
 */
const noStoreNotFound = () => noStoreJson({ error: 'Not found' }, { status: 404 })

/**
 * A friend's saved meals, for browsing and copying. **`[id]` is the FRIENDSHIP id**, as in the sibling
 * `PATCH/DELETE /api/friends/[id]` (Next requires one slug name per level), not a user id: the server
 * works out who the friend is, so the client never names a user it may read.
 *
 * Only name, servings, ingredients and macros leave, plus `mealId` (the saved meal's own id, for the
 * copy to dedupe on) and `savedAt`: no times eaten, no image, no tags. A
 * copy goes through `saveSharedMealToLibrary` on the device, which is why nothing here is writable.
 * `savedAt` is `createdAt`, since `saved_meals` has no edit time.
 */
async function handleGet(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(userId)

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return noStore(badId)

  // Keyed on the viewer and applied before any lookup, so probing friendship ids costs the prober.
  if (!rateLimit(`friend-saved-meals:${userId}`, 30, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  try {
    const repo = await getRepositoryAsync()
    const meals = await repo.listFriendSavedMeals(id, userId)
    if (!meals) return noStoreNotFound()

    return noStoreJson({
      meals: meals
        .map(m => ({ mealId: m.id, savedAt: m.createdAt.toISOString(), meal: sharedMealFromSaved(m) }))
        // `saveSharedMealToLibrary` refuses an empty recipe, so a meal with no usable ingredient is
        // not offered rather than offered and failing on tap.
        .filter(m => m.meal.ingredients.length > 0),
    })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/friends/[id]/saved-meals' })
    return noStoreJson({ error: 'Could not load that library' }, { status: 500 })
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends/[id]/saved-meals', handleGet))
