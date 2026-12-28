import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, noStoreEmpty } from '@/lib/api/no-store'
import { refusalResponse, isRefusal, invalidUuidResponse, tooManyRequests } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'
import { z } from 'zod'

// #4942: the action is checked by schema, strictly, like the request body beside it.
const patchBody = z.object({ action: z.enum(['accept', 'decline']) }).strict()

// One action string.
const MAX_BODY_BYTES = 4 * 1024

async function handlePatch(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`${session.user.id}:friends-write`, 30, 60_000)) return noStore(tooManyRequests())
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return noStore(badId)
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? noStoreJson({ error: 'Request too large' }, { status: 413 })
      : noStoreJson({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = patchBody.safeParse(read.body)
  if (!parsed.success) return noStoreJson({ error: 'Invalid action' }, { status: 400 })
  const { action } = parsed.data
  const repo = await getRepositoryAsync()
  try {
    if (action === 'accept') {
      const friendship = await repo.acceptFriendRequest(id, session.user.id)
      return noStoreJson({ friendship })
    }
    if (action === 'decline') {
      await repo.declineFriendRequest(id, session.user.id)
      return noStoreEmpty()
    }
    return noStoreJson({ error: 'Invalid action' }, { status: 400 })
  } catch (e: unknown) {
    if (!isRefusal(e)) reportServerError(e, { userId: session.user.id, url: '/api/friends/[id]' })
    return noStore(refusalResponse(e, 'Could not update that request'))
  }
}

async function handleDelete(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`${session.user.id}:friends-write`, 30, 60_000)) return noStore(tooManyRequests())
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return noStore(badId)
  const repo = await getRepositoryAsync()
  await repo.removeFriend(id, session.user.id)
  return noStoreEmpty()
}

export const PATCH = withFaultAnswers('/api/friends/[id]', handlePatch)
export const DELETE = withFaultAnswers('/api/friends/[id]', handleDelete)
