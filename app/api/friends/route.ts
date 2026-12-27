import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { z } from 'zod'
import { isNotFoundError, isUserFacingError } from '@trainingai/shared/errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { FRIEND_REQUEST_ANSWER } from '@trainingai/shared/friend-request-answer'

// One email or friend code.
const MAX_BODY_BYTES = 4 * 1024

// #4744: an email is at most 254 characters and a friend code is shorter; anything else is no
// account, so it never reaches the lookup.
const requestBody = z.object({ emailOrCode: z.string().trim().min(3).max(254) }).strict()

// #4744, #4756: a request to a real account, to no account, to someone already asked and to a
// friend all answer 202 with this one body, so this answer alone does not say which emails or
// friend codes hold an account, or who is friends with whom. #4756 accepted that the sender's own
// list (GET /api/friends) then shows a sent request when one was made and none when it was not, so
// a person can still tell by waiting for it to appear; that row carries no id of the other account
// (#4803). The screens show the text and then re-read their own list; neither reads the new
// friendship from this answer. Errors that name nothing about another account (bad body, asking
// yourself, rate limit, not signed in) keep their own answers.
const SAME_ANSWER = FRIEND_REQUEST_ANSWER

async function handleGet() {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  const repo = await getRepositoryAsync()
  const friendships = await repo.listFriendships(session.user.id)
  return noStoreJson({ friendships })
}

async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)

  // 10 friend-request attempts per user per 15 minutes. The answer no longer depends on whether the
  // account exists; the limit stays as a second layer against guessing and against request spam.
  if (!rateLimit(`friend-request:${session.user.id}`, 10, 15 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = requestBody.safeParse(read.body)
  if (!parsed.success) {
    return noStoreJson({ error: 'emailOrCode must be 3 to 254 characters' }, { status: 400 })
  }
  const { emailOrCode } = parsed.data
  const repo = await getRepositoryAsync()
  try {
    // #4702: when they had already asked you, theirs is accepted. The answer is the same either way;
    // the caller's own list shows the result.
    await repo.sendFriendRequest(session.user.id, emailOrCode)
    return noStoreJson({ message: SAME_ANSWER }, { status: 202 })
  } catch (e: unknown) {
    if (isNotFoundError(e) || (isUserFacingError(e) && e.status === 409)) {
      return noStoreJson({ message: SAME_ANSWER }, { status: 202 })
    }
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends' })
    return noStore(refusalResponse(e, 'Could not send that request'))
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends', handleGet))
export const POST = withFaultAnswers('/api/friends', handlePost)
