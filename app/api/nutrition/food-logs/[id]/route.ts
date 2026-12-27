import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { isFoodLogDeletedError } from '@trainingai/shared/errors'
import { invalidUuidResponse, withRouteErrors, tooManyRequests } from '@/lib/api/route-errors'
import { QUANTITY_MULTIPLIER_MIN, QUANTITY_MULTIPLIER_MAX, quantityMultiplierInRange } from '@trainingai/shared/nutrition/quantity-bounds'
import { rateLimit } from '@/lib/rate-limit'

// One number. 4 KB is already two orders of magnitude of headroom.
const MAX_BODY_BYTES = 4 * 1024

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:food-logs-write`, 120, 60_000)) return tooManyRequests()
  const { id } = await params
  // Q-482's id guard runs before Q-322's body read: refusing a malformed id costs nothing, and
  // there is no reason to buffer a body for a request that cannot succeed.
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { quantityMultiplier } = (read.body ?? {}) as { quantityMultiplier?: unknown }
  if (!quantityMultiplierInRange(quantityMultiplier)) {
    return NextResponse.json({ error: `quantityMultiplier must be between ${QUANTITY_MULTIPLIER_MIN} and ${QUANTITY_MULTIPLIER_MAX}` }, { status: 400 })
  }
  const repo = await getRepository()
  // RV-33: `updateFoodLog` throws `NotFoundError` for an id that is not the caller's — the correct
  // refusal — and with no guard here it escaped as an empty-bodied 500 and an `error_events` row
  // filed as a server fault. Same miss Q-463 fixed on the sibling `[id]` routes.
  return withRouteErrors(async () => {
    try {
      return NextResponse.json(await repo.updateFoodLog(id, userId, quantityMultiplier))
    } catch (err) {
      // #5255: deleted since this screen read it. Answered as a deleted saved meal is.
      if (isFoodLogDeletedError(err)) return NextResponse.json({ id, deleted: true })
      throw err
    }
  })
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:food-logs-write`, 120, 60_000)) return tooManyRequests()
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const repo = await getRepository()
  // RV-45: a delete that matched no row is reported as one that removed something, and the
  // sheets that call this do `if (!res.ok) throw` — so a refused cross-account delete, or a
  // stale id, confirms itself to the user and the row returns on the next pull. 404 matches
  // the Q-556 reference on activity-logs.
  const deleted = await repo.deleteFoodLog(id, userId)
  if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ success: true })
}
