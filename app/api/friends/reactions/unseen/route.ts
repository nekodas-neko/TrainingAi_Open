import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { ReactionSinceSchema } from '@trainingai/shared/validation/friend-reactions'

/** How many reactions on the caller's own events arrived after `?since=` (all of them without it), and the clock of that read. */
async function handleGet(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-reactions-unseen:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const raw = new URL(req.url).searchParams.get('since')
  const since = raw === null ? null : ReactionSinceSchema.safeParse(raw)
  if (since && !since.success) return noStoreJson({ error: 'since must be an ISO date and time' }, { status: 400 })
  try {
    // `asOf` is the server's clock for this same read, so the next `since` can never skip a cheer made after the count (#4851).
    const { count, asOf } = await (await getRepositoryAsync()).countUnseenFriendReactions(session.user.id, since ? since.data : null)
    return noStoreJson({ count, asOf })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/reactions/unseen' })
    return noStore(refusalResponse(e, 'Could not count reactions'))
  }
}

export const GET = withNoStore(withFaultAnswers('/api/friends/reactions/unseen', handleGet))
