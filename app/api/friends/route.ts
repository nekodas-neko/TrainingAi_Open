import { withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson } from '@/lib/api/no-store'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'

// One email or friend code.
const MAX_BODY_BYTES = 4 * 1024

async function handleGet() {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  const repo = await getRepositoryAsync()
  const friendships = await repo.listFriendships(session.user.id)
  return noStoreJson({ friendships })
}

async function handlePost(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })

  // 10 friend-request attempts per user per 15 minutes — limits how fast an
  // account can be used to enumerate registered emails via the 201/400 split
  // in sendFriendRequest below.
  if (!rateLimit(`friend-request:${session.user.id}`, 10, 15 * 60 * 1000)) {
    return noStoreJson({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { emailOrCode } = (read.body ?? {}) as { emailOrCode?: unknown }
  if (!emailOrCode || typeof emailOrCode !== 'string') {
    return noStoreJson({ error: 'emailOrCode required' }, { status: 400 })
  }
  const repo = await getRepositoryAsync()
  try {
    const friendship = await repo.sendFriendRequest(session.user.id, emailOrCode.trim())
    // #4702: when they had already asked you, theirs is accepted and the answer says so.
    return noStoreJson(
      friendship.status === 'accepted' ? { friendship, message: "You're now friends" } : { friendship },
      { status: 201 },
    )
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends' })
    return noStore(refusalResponse(e, 'Could not send that request'))
  }
}

export const GET = withFaultAnswers('/api/friends', handleGet)
export const POST = withFaultAnswers('/api/friends', handlePost)
