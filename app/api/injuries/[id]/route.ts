import { NextRequest, NextResponse } from 'next/server'
import { withRouteErrors, invalidUuidResponse, isLockWaitTimeout, tooManyRequests } from '@/lib/api/route-errors'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { injuryAreaTakenMessage, normalizeInjuryArea } from '@trainingai/shared/injury-area'
import { InjuryPatchSchema } from '@trainingai/shared/validation/injury'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'

// One injury with its notes.
const MAX_BODY_BYTES = 16 * 1024


export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:injuries-write`, 30, 60_000)) return tooManyRequests()

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = InjuryPatchSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const repo = await getRepository()
  // Q-463: an id that is not yours (or does not exist) answered 500 with an empty body.
  return withRouteErrors(async () => {
    // The schema accepts both separators (localDateString emits slashes); the DATE columns must get
    // dashes, since `2026/08/09` is DateStyle-dependent at the driver.
    const { startedDate, resolvedDate, muscleName, ...rest } = parsed.data
    // #4453: under the area lock(s), a change that would leave two active injuries for one area is refused.
    let result
    try {
      result = await repo.updateInjuryOneActivePerArea(id, session.user!.id!, {
        ...rest,
        // #4426: an area is stored in its one normal form, as the Coach and the sync push store it.
        ...(muscleName !== undefined ? { muscleName: normalizeInjuryArea(muscleName) } : {}),
        ...(startedDate !== undefined ? { startedDate: startedDate.replace(/\//g, '-') } : {}),
        ...(resolvedDate !== undefined ? { resolvedDate: resolvedDate?.replace(/\//g, '-') ?? null } : {}),
      })
    } catch (err) {
      // The area locks wait a bounded time; a holder that outlasts it is a retry, not a fault.
      if (isLockWaitTimeout(err)) return NextResponse.json({ error: 'Busy, try again', busy: true }, { status: 503 })
      throw err
    }
    if (!result.ok) {
      return NextResponse.json(
        { error: injuryAreaTakenMessage(result.conflictingArea), code: 'injury_area_taken', conflictingId: result.conflictingId },
        { status: 409 },
      )
    }
    return NextResponse.json(result.injury)
  })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:injuries-write`, 30, 60_000)) return tooManyRequests()

  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId
  const repo = await getRepository()
  return withRouteErrors(async () => {
    // RV-45: a delete that matched no row is reported as one that removed something, and the
    // sheets that call this do `if (!res.ok) throw` — so a refused cross-account delete, or a
    // stale id, confirms itself to the user and the row returns on the next pull. 404 matches
    // the Q-556 reference on activity-logs.
    const deleted = await repo.deleteInjury(id, session.user!.id!)
    if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ ok: true })
  })
}
