import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { SavedMealSchema } from '@trainingai/shared/validators/saved-meal'
import { isSavedMealDeletedError } from '@trainingai/shared/errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse, withRouteErrors, tooManyRequests } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { wantsPhotoVersions, withPhotoVersion } from '@trainingai/shared/nutrition/food-photo'

// 100 items of a uuid and a multiplier plus a 120-char name is well under 10 KB.
// 64 KB, raised from 32 KB with Q-396. A capped thumbnail is 16 KB DECODED, which is ~21.3 KB of
// base64 characters, and a 100-item meal is ~6 KB on top — 32 KB would have rejected a legitimate
// max-size image with a 413 that looked like a bug in the upload.
const MAX_BODY_BYTES = 64 * 1024

async function getHandler(req?: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const repo = await getRepository()
  const meals = await repo.listSavedMeals(userId)
  // #4429. The ingredients are food rows; the meal's own picture is not one and is sent as it is.
  const body = req && wantsPhotoVersions(req)
    ? meals.map((meal) => ({
        ...meal,
        items: meal.items.map((item) => ({ ...item, foodItem: item.foodItem && withPhotoVersion(item.foodItem) })),
      }))
    : meals
  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:saved-meals`, 60, 60_000)) return tooManyRequests()
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = SavedMealSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  const { id, name, items, servings, imageDataUri, mealTypeIds } = parsed.data
  const repo = await getRepository()
  // A refused write — an unknown food item, or a meal type that is not this user's (BF-11e) — is a
  // 400 with a message, not a bare 500. It also matters offline: the outbox treats 5xx as "retry"
  // and 4xx as "quarantine", and a mutation that can never succeed must not be retried forever.
  return withRouteErrors(async () => {
    try {
      const meal = await repo.createSavedMeal(userId, name, items, id, servings, imageDataUri, mealTypeIds)
      return NextResponse.json(meal, { status: 201 })
    } catch (err) {
      // #4312: a replayed create for a meal deleted since is accepted and changes nothing.
      if (isSavedMealDeletedError(err)) return NextResponse.json({ id, deleted: true })
      throw err
    }
  })
}

export const GET = withNoStore(getHandler)
