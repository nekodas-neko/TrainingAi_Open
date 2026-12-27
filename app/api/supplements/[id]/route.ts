import { NextRequest, NextResponse } from 'next/server'
import { withRouteErrors, invalidUuidResponse, tooManyRequests } from '@/lib/api/route-errors'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { SupplementPatchSchema } from '@trainingai/shared/validation/supplement'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'
import { isSupplementDeletedError } from '@trainingai/shared/errors'

// One supplement.
const MAX_BODY_BYTES = 16 * 1024


export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:supplements-write`, 60, 60_000)) return tooManyRequests()
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = SupplementPatchSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const repo = await getRepository()
  // Q-463: an id that is not yours (or does not exist) answered 500 with an empty body.
  return withRouteErrors(async () => {
    try {
      return NextResponse.json(await repo.updateSupplement(id, session.user!.id!, parsed.data))
    } catch (err) {
      // #5255: deleted since this screen read it. Answered as a deleted food log is.
      if (isSupplementDeletedError(err)) return NextResponse.json({ id, deleted: true })
      throw err
    }
  })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:supplements-write`, 60, 60_000)) return tooManyRequests()
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const repo = await getRepository()
  return withRouteErrors(async () => {
    // RV-45: a delete that matched no row is reported as one that removed something, and the
    // sheets that call this do `if (!res.ok) throw` — so a refused cross-account delete, or a
    // stale id, confirms itself to the user and the row returns on the next pull. 404 matches
    // the Q-556 reference on activity-logs.
    const deleted = await repo.deleteSupplement(id, session.user!.id!)
    if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ ok: true })
  })
}
