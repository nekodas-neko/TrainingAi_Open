import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidBodyResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { AddReactionBodySchema, ReactionSinceSchema } from '@trainingai/shared/validation/friend-reactions'

// #4680. An event id, a kind and a reaction: a few hundred bytes at most.
const MAX_BODY_BYTES = 1024

/** Reactions the caller gave and received between current friends, newest first. `?since=` is the
 *  `asOf` of an earlier answer. */
async function handleGet(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-reactions-list:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const raw = new URL(req.url).searchParams.get('since')
  const since = raw === null ? null : ReactionSinceSchema.safeParse(raw)
  if (since && !since.success) return noStoreJson({ error: 'since must be an ISO date and time' }, { status: 400 })
  try {
    const list = await (await getRepositoryAsync()).listFriendReactions(session.user.id, since ? since.data : null)
    return noStoreJson(list)
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/reactions' })
    return noStore(refusalResponse(e, 'Could not load reactions'))
  }
}

/** React to a friend's personal record or finished session. */
async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-reactions-add:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = AddReactionBodySchema.safeParse(read.body ?? {})
  if (!parsed.success) return noStore(invalidBodyResponse(parsed.error))

  try {
    const { created, reaction } = await (await getRepositoryAsync()).addFriendReaction(session.user.id, parsed.data)
    return noStoreJson({ reaction }, { status: created ? 201 : 200 })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/reactions' })
    return noStore(refusalResponse(e, 'Could not add that reaction'))
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends/reactions', handleGet))
export const POST = withFaultAnswers('/api/friends/reactions', handlePost)
