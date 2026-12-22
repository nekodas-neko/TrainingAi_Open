import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { HeldRelationshipsBodySchema } from '@trainingai/shared/validation/trainer'

// 200 pairs of uuids.
const MAX_BODY_BYTES = 32 * 1024

/**
 * #4943. "Are these still on?" for the relationships a phone holds its trainer's notes for. The phone
 * deletes on `ended` and on nothing else, so any failure is an error answer, never a shorter list.
 * A POST only because the ids are a body; it writes nothing. `userId` says whose answer this is.
 */
async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-relationships-held:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = HeldRelationshipsBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))

  try {
    const relationships = await (await getRepositoryAsync())
      .heldRelationshipStates(session.user.id, parsed.data.relationships)
    return noStoreJson({ userId: session.user.id, relationships })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/relationships/held' })
    return noStore(refusalResponse(e, 'Could not check those relationships'))
  }
}

export const POST = withNoStore(handlePost)
