import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { includesProgramLinks, RequestTraineeBodySchema } from '@trainingai/shared/validation/trainer'
import { isNotFoundError, isUserFacingError } from '@trainingai/shared/errors'
import { FRIEND_REQUEST_ANSWER } from '@trainingai/shared/friend-request-answer'

// One email or friend code.
const MAX_BODY_BYTES = 4 * 1024

// #4942: a request to a real account, to no account, to an inactive account, to someone already asked
// and to someone who ended it within the cool-off all answer 202 with this one body, as the friend
// route does (#4744, #4756), so the answer alone does not say which emails or friend codes hold an
// account. The caller reads their own relationships list for the result. Errors that name nothing
// about another account (bad body, asking yourself, rate limit, not signed in) keep their own answers.
const SAME_ANSWER = FRIEND_REQUEST_ANSWER

/**
 * Both sides of the viewer's trainer relationships: who they train, and who trains them. With
 * `?include=programs` (#4877) also the programs-only links, under their own key.
 */
async function handleGet(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-relationships:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  try {
    const repo = await getRepositoryAsync()
    const relationships = await repo.listTrainerRelationships(session.user.id)
    if (!includesProgramLinks(req.url)) return noStoreJson(relationships)
    return noStoreJson({ ...relationships, programLinks: await repo.listProgramLinks(session.user.id) })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/relationships' })
    return noStore(refusalResponse(e, 'Could not load trainer relationships'))
  }
}

export const GET = withNoStore(handleGet)

/** Ask someone to be your trainee. They must accept before you can do anything for them. */
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })

  // 10 per user per 15 minutes — the same budget as friend requests. The answer no longer depends on
  // whether the account exists; the limit stays as a second layer against guessing and request spam.
  if (!rateLimit(`trainer-request:${session.user.id}`, 10, 15 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = RequestTraineeBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))

  try {
    await (await getRepositoryAsync()).requestTrainee(session.user.id, parsed.data.emailOrCode)
    return noStoreJson({ message: SAME_ANSWER }, { status: 202 })
  } catch (e: unknown) {
    if (isNotFoundError(e) || (isUserFacingError(e) && e.status === 409)) {
      return noStoreJson({ message: SAME_ANSWER }, { status: 202 })
    }
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/relationships' })
    return noStore(refusalResponse(e, 'Could not send that request'))
  }
}
