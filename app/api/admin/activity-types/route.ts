import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin, adminErrorResponse } from '@/lib/admin'
import { getRepository } from '@/lib/data'
import { z } from 'zod'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { routeErrorResponse, tooManyRequests } from '@/lib/api/route-errors'
import { withNoStore } from '@/lib/api/no-store'
import { rateLimit } from '@/lib/rate-limit'

// One activity type.
const MAX_BODY_BYTES = 8 * 1024

const ACTIVITY_TYPE_ID = /^[a-z0-9-]{1,60}$/

const ActivityTypeBody = z.object({
  label:           z.string().min(1).max(40),
  icon:            z.string().min(1).max(60),
  isDistanceBased: z.boolean(),
  sortOrder:       z.number().int(),
}).strict()

async function getHandler() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }

  const repo = await getRepository()
  const activityTypes = await repo.listActivityTypes()
  return NextResponse.json({ activityTypes })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const body = ActivityTypeBody.safeParse(read.body)
  if (!body.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const repo = await getRepository()
  const activityType = await repo.createActivityType(body.data)
  return NextResponse.json({ activityType }, { status: 201 })
}

export async function PATCH(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { id, ...rest } = (read.body ?? {}) as Record<string, unknown>
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })

  // Typed explicitly now the body is `unknown` rather than `any` — `id` went into the repository
  // on a destructure alone.
  if (typeof id !== 'string') return NextResponse.json({ error: 'id required' }, { status: 400 })
  const body = ActivityTypeBody.partial().safeParse(rest)
  if (!body.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const repo = await getRepository()
  // RV-46: the handler's only `try` wrapped `requireAdmin`, so `updateActivityType`'s typed
  // `NotFoundError` escaped uncaught — an unknown id answered 500 with an empty body and filed the
  // refusal into `error_events` as a server fault. `routeErrorResponse` re-throws anything it does
  // not recognise, so a real bug still reaches `onRequestError`.
  try {
    const activityType = await repo.updateActivityType(id, body.data)
    return NextResponse.json({ activityType })
  } catch (err) {
    return routeErrorResponse(err)
  }
}

export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }

  if (!rateLimit(`admin-activity-types-delete:${session.user.id}`, 20, 60_000)) return tooManyRequests()
  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })
  // Not a uuid: the id is the slug `createActivityType` makes from the label.
  if (!ACTIVITY_TYPE_ID.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  if (id === 'other') return NextResponse.json({ error: "Cannot delete the 'other' activity type" }, { status: 400 })

  const repo = await getRepository()
  try {
    // RV-45: a delete that matched no row is reported as one that removed something, and the
    // sheets that call this do `if (!res.ok) throw` — so a refused cross-account delete, or a
    // stale id, confirms itself to the user and the row returns on the next pull. 404 matches
    // the Q-556 reference on activity-logs.
    const deleted = await repo.deleteActivityType(id)
    if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch {
    return NextResponse.json({ error: 'Activity type is in use' }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}

export const GET = withNoStore(getHandler)
