import { NextResponse } from 'next/server'
import { FoodItemFieldsSchema } from '@trainingai/shared/validation/food-item'
import { rejectMealImage, mealImageRejectionMessage, FOOD_ITEM_IMAGE_MAX_BYTES } from '@trainingai/shared/nutrition/meal-image'
import { sanitiseFoodItemNutrition } from '@trainingai/shared/nutrition/scan-totals'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse, tooManyRequests } from '@/lib/api/route-errors'
import { wantsPhotoVersions, withPhotoVersion } from '@trainingai/shared/nutrition/food-photo'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'

// One food item: a name, a brand, a dozen macro numbers — and, since BF-35, an image.
//
// **LB-101. Derived from the image cap rather than restated, because the two had already drifted.**
// This was a flat `8 * 1024`, written when the route carried no image at all. Base64 costs a third
// more than the bytes it encodes, so an image at its OWN permitted 16 KB is ~21.8 KB on the wire and
// the request was refused with a 413 by `readJsonLimited` **before `rejectMealImage` ever ran** —
// the user did not lose the picture, they lost the food. Measured 2026-09-13 driving the real capture
// flow: a 128 px WebP of a detailed source came back 6,612 bytes = 8,816 base64 characters and the
// save 413'd, while a smooth photo-like source came back 1,410 and fitted. It bit detailed photos,
// not every photo, which is why it survived BF-35's own testing.
//
// The 4 KB on top is the rest of the item — a name, a brand and the macro numbers — with room to
// spare; the point of the expression is that raising the image cap now raises this by construction.
const MAX_BODY_BYTES = Math.ceil(FOOD_ITEM_IMAGE_MAX_BYTES * 4 / 3) + 4 * 1024

// Shared with the offline push branch so the two cannot drift (Q-24 §5).
const FoodItemSchema = FoodItemFieldsSchema

async function getHandler(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const params = new URL(req.url).searchParams
  const barcode = params.get('barcode')
  // #3651. `barcode` resolves a scan against the whole library; `q` is the name search.
  if (barcode !== null && (barcode.trim().length === 0 || barcode.length > 64)) {
    return NextResponse.json({ error: 'Invalid barcode' }, { status: 400, headers: { "Cache-Control": "private, no-store" } })
  }
  const q = params.get('q') ?? ''
  const repo = await getRepository()
  const items = barcode !== null
    ? await repo.findFoodItemsByBarcode(userId, barcode)
    : await repo.searchFoodItems(userId, q)
  const body = wantsPhotoVersions(req) ? items.map(withPhotoVersion) : items
  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:food-items`, 300, 60_000)) return tooManyRequests()
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = FoodItemSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  const body = parsed.data
  // A scanned or looked-up food gets the same Atwater repair the scan path applies before the user
  // sees it. A hand-entered one keeps its values (#2876): the repair read untouched macro fields as
  // 0 g and saved a 50 kcal food at 0 kcal. The offline push branch makes the same call.
  const sanitised = sanitiseFoodItemNutrition({
    calories: body.calories, proteinG: body.proteinG, carbsG: body.carbsG, fatG: body.fatG,
    servingSizeG: body.servingSizeG, fiberG: body.fiberG, sugarG: body.sugarG,
    sodiumMg: body.sodiumMg, satFatG: body.satFatG,
  }, body.source)
  // BF-35. Server-side, always — a client-side cap is not a cap, and this one is a SYNC budget:
  // `food_items` rides the outbox and the device's SQLite copy, so an oversized image is paid on
  // every device forever. Interactive caller, so it is refused with a message; the offline push
  // branch drops the field instead (see `pushMutations`), because a picture must not cost a food.
  const imageRejection = rejectMealImage(body.imageDataUri, FOOD_ITEM_IMAGE_MAX_BYTES)
  if (imageRejection) {
    return NextResponse.json(
      { error: mealImageRejectionMessage(imageRejection, FOOD_ITEM_IMAGE_MAX_BYTES) },
      { status: 400 },
    )
  }

  const repo = await getRepository()
  const item = await repo.createFoodItem(userId, {
    name: body.name, brand: body.brand,
    servingSizeG: sanitised.servingSizeG ?? 100,
    calories: sanitised.calories ?? 0,
    proteinG: sanitised.proteinG ?? 0,
    carbsG: sanitised.carbsG ?? 0,
    fatG: sanitised.fatG ?? 0,
    fiberG: sanitised.fiberG, sugarG: sanitised.sugarG,
    sodiumMg: sanitised.sodiumMg, satFatG: sanitised.satFatG,
    source: body.source ?? 'manual',
    barcode: body.barcode, region: body.region ?? 'AU',
    imageDataUri: body.imageDataUri ?? null,
  }, {
    // BF-38. An interactive create returns whatever id it is given, so handing back the row the
    // user already has is safe here in a way it is not on the offline push path (see the slice).
    // The rule is exact on name, brand, serving size and macros — it catches the repeat, never the
    // near-miss.
    reuseExisting: true,
  })
  return NextResponse.json(item, { status: 201 })
}

export const GET = withNoStore(getHandler)
