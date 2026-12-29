import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidUuidResponse, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { logError } from '@/lib/observability/log-error'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { requireMaySendProgramTo, requireTrainerOf } from '@/lib/trainer'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { AssignProgramBodySchema } from '@trainingai/shared/validation/trainer'

// A whole program with its sessions and exercises — the same ceiling as /api/workout-templates.
const MAX_BODY_BYTES = 256 * 1024

type Ctx = { params: Promise<{ traineeId: string }> }

/** What this trainer has assigned to this trainee: summaries only, never the trainee's other data. */
async function handleGet(_req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-assigned-list:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const { traineeId } = await params
  const badId = invalidUuidResponse(traineeId)
  if (badId) return noStore(badId)

  try {
    await requireTrainerOf(session.user.id, traineeId)
    const programs = await (await getRepositoryAsync()).listProgramsAssignedBy(session.user.id, traineeId)
    return noStoreJson({ programs })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/trainees/[traineeId]/programs' })
    return noStore(refusalResponse(e, 'Could not load assigned programs'))
  }
}

export const GET = withNoStore(handleGet)

/**
 * Build a program in the trainee's account and assign it, in one call. The trainee must have
 * accepted: as a trainee, or (#4877) a friend's request to send programs. The body is Zod-whitelisted and carries no ids except `styleId`, which names a style in
 * the TRAINER's library and is replaced by a copy the trainee owns. The program arrives inactive.
 */
export async function POST(req: Request, { params }: Ctx) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-assign:${session.user.id}`, 20, 60 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const { traineeId } = await params
  const badId = invalidUuidResponse(traineeId)
  if (badId) return noStore(badId)

  // The guard runs before the body is read: someone who may not send to this person learns
  // nothing from how their body validates.
  try {
    await requireMaySendProgramTo(session.user.id, traineeId)
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/trainees/[traineeId]/programs' })
    return noStore(refusalResponse(e, 'Could not assign that program'))
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = AssignProgramBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))

  try {
    const { assignmentId, program, via } = await (await getRepositoryAsync())
      .assignProgramToTrainee(session.user.id, traineeId, parsed.data.program)
    // #4877: the saved copy can carry a number after its name because the friend already has one so
    // called, so a programs-link sender is not given the copy back.
    return noStoreJson(via === 'programs' ? { ok: true, assignmentId } : { ok: true, assignmentId, program }, { status: 201 })
  } catch (e: unknown) {
    if (!isRefusal(e)) {
      reportServerError(e, { userId: session.user.id, url: '/api/trainer/trainees/[traineeId]/programs' })
      logError('[trainer assign POST]', e)
    }
    return noStore(refusalResponse(e, 'Could not assign that program'))
  }
}
