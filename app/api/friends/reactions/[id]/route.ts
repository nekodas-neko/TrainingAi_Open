import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { isUuid } from '@trainingai/shared/validation/uuid'

/** Take back your own reaction. A reaction that is not yours, or is already gone, is a 404. */
async function handleDelete(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-reactions-remove:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  const { id } = await params
  if (!isUuid(id)) return noStoreJson({ error: 'Reaction not found' }, { status: 404 })
  try {
    await (await getRepositoryAsync()).removeFriendReaction(session.user.id, id)
    return noStoreJson({ ok: true })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/reactions/[id]' })
    return noStore(refusalResponse(e, 'Could not remove that reaction'))
  }
}

export const DELETE = withFaultAnswers('/api/friends/reactions/[id]', handleDelete)
