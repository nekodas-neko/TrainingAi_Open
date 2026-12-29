import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { RequestProgramLinkBodySchema } from '@trainingai/shared/validation/trainer'
import { PROGRAM_LINK_ANSWER } from '@trainingai/shared/friend-request-answer'

// One account id.
const MAX_BODY_BYTES = 4 * 1024

/**
 * #4877. Ask a friend to accept programs from you. Accepting, ending and listing go through
 * `/api/trainer/relationships` with `?include=programs`.
 */
async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-program-link:${session.user.id}`, 10, 15 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = RequestProgramLinkBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))

  try {
    await (await getRepositoryAsync()).requestProgramLink(session.user.id, parsed.data.friendId)
    return noStoreJson({ message: PROGRAM_LINK_ANSWER }, { status: 202 })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/program-links' })
    return noStore(refusalResponse(e, 'Could not send that request'))
  }
}

export const POST = withNoStore(handlePost)
