import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson } from '@/lib/api/no-store'
import { tooManyRequests } from '@/lib/api/route-errors'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'

/**
 * #4943: a new friend code for the signed-in account, and no other: nothing is read from the request.
 * The old code stops finding the account at once. A screen that calls this must then run
 * `invalidateUserProfile()`, because the profile it caches holds the old code.
 */
async function handlePost() {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friend-code-new:${session.user.id}`, 5, 24 * 60 * 60 * 1000)) return noStore(tooManyRequests())
  const friendCode = await (await getRepositoryAsync()).regenerateFriendCode(session.user.id)
  if (!friendCode) return noStoreJson({ error: 'Not found' }, { status: 404 })
  return noStoreJson({ friendCode })
}

export const POST = withFaultAnswers('/api/user/friend-code', handlePost)
