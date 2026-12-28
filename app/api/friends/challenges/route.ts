import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { isUuid } from '@trainingai/shared/validation/uuid'
import { CreateChallengeBodySchema } from '@trainingai/shared/validation/friend-challenges'

// #4694. A metric and up to four friend ids: a few hundred bytes at most.
const MAX_BODY_BYTES = 1024

/**
 * The challenges the caller is in or invited to: invites, running, and the last few that ended. With
 * `?id=` it is one challenge's scoreboard instead (one path, so the phone can drop every saved copy of
 * either read by this path alone). A stranger, a non-member and an invitee who has not accepted all get
 * the same 404 for a scoreboard.
 */
async function handleGet(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-challenges-list:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const id = new URL(req.url).searchParams.get('id')
  if (id !== null && !isUuid(id)) return noStoreJson({ error: 'Challenge not found' }, { status: 404 })
  try {
    const repo = await getRepositoryAsync()
    return noStoreJson(id === null ? await repo.listFriendChallenges(session.user.id) : await repo.getFriendChallengeScoreboard(session.user.id, id))
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/challenges' })
    return noStore(refusalResponse(e, 'Could not load challenges'))
  }
}

/** Start a 7-day challenge and invite friends. An invitee who is not an accepted friend is a 404. */
async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-challenges-create:${session.user.id}`, 10, 60 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = CreateChallengeBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))
  try {
    const { id } = await (await getRepositoryAsync()).createFriendChallenge(session.user.id, parsed.data)
    return noStoreJson({ id }, { status: 201 })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/challenges' })
    return noStore(refusalResponse(e, 'Could not start that challenge'))
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends/challenges', handleGet))
export const POST = withFaultAnswers('/api/friends/challenges', handlePost)
