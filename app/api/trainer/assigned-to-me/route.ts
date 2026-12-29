import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { includesProgramLinks } from '@trainingai/shared/validation/trainer'

/**
 * The trainee's side: the programs their trainers gave them and who sent each. Kept after a
 * revocation. With `?include=programs` (#4877) also those friends sent, as `fromFriends`.
 */
async function handleGet(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`trainer-assigned-to-me:${session.user.id}`, 60, 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }
  try {
    const repo = await getRepositoryAsync()
    const assignments = await repo.listProgramsAssignedTo(session.user.id)
    if (!includesProgramLinks(req.url)) return noStoreJson({ assignments })
    return noStoreJson({ assignments, fromFriends: await repo.listProgramsSentByFriends(session.user.id) })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/trainer/assigned-to-me' })
    return noStore(refusalResponse(e, 'Could not load your assigned programs'))
  }
}

export const GET = withNoStore(handleGet)
