import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { isUuid } from '@trainingai/shared/validation/uuid'

/** Cancel a challenge you made, while it has not finished. Only the creator's own challenge is touched; anyone else, or a challenge that is over or already cancelled, gets the 404. */
async function handlePost(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-challenges-cancel:${session.user.id}`, 30, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const { id } = await params
  if (!isUuid(id)) return noStoreJson({ error: 'Challenge not found' }, { status: 404 })
  try {
    await (await getRepositoryAsync()).cancelFriendChallenge(session.user.id, id)
    return noStoreJson({ ok: true })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/challenges/[id]/cancel' })
    return noStore(refusalResponse(e, 'Could not do that'))
  }
}

export const POST = withFaultAnswers('/api/friends/challenges/[id]/cancel', handlePost)
