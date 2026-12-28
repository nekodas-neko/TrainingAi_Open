// #5019, #5287. The one way in for a request that carries an assistant key: `/api/mcp` and the
// nutrition-day read both pass through here, so they cannot come to differ on who gets in or on what
// a refusal looks like. A signed-in session is never read.
import { NextRequest, NextResponse } from 'next/server'
import { getRepository } from '@/lib/data'
import type { WorkoutRepository } from '@/lib/data/repository'
import type { AssistantKey } from '@/lib/data/postgres/slices/assistant-keys'
import type { User } from '@trainingai/shared/types/user'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'
import { clientIp } from '@trainingai/shared/http/client-ip'
import type { AssistantKeyAreas } from '@trainingai/shared/assistant/key'
import { hashAssistantKey } from '@/lib/auth/assistant-key-hash'
import { logError } from '@/lib/observability/log-error'
import { reportServerError } from '@/lib/observability'
import { redactedFault } from '@/lib/observability/redacted-fault'

// Both counted in this process only: a shared row per request would be a database write per read.
const MEMORY_ONLY = { memoryOnly: true }

export interface AssistantDoor {
  /** The route's path, as a fault is recorded against it. */
  url: string
  /** The start of the two rate-limit bucket names. */
  bucket: string
  /** The tag a fault is logged under, and the words it is recorded as. */
  logTag: string
  faultLabel: string
  perAddressPerMinute: number
  perKeyPerMinute: number
  /** Whether a live key of this kind may use this route. A key that may not is answered as a key that does not work. */
  admits: (areas: AssistantKeyAreas) => boolean
  /** Runs for an admitted key before its account is read; a response it returns is the answer. */
  beforeAccount?: () => Promise<Response | null>
}

export interface AssistantCaller {
  repo: WorkoutRepository
  key: AssistantKey
  user: User
}

/** One answer for every key that does not work, whatever is wrong with it. */
function refused(): NextResponse {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })
}

export async function throughAssistantDoor(
  req: NextRequest, door: AssistantDoor, handle: (caller: AssistantCaller) => Promise<Response>,
): Promise<Response> {
  if (!rateLimit(`${door.bucket}-address:${clientIp(req)}`, door.perAddressPerMinute, 60_000, MEMORY_ONLY)) return tooManyRequests()

  const presented = /^Bearer ([^\s]+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
  const keyHash = presented ? hashAssistantKey(presented) : null
  if (!keyHash) return refused()

  // Known only once the key has been looked up; a fault before that is nobody's.
  let userId: string | undefined
  try {
    const repo = await getRepository()
    const key = await repo.findLiveAssistantKeyByHash(keyHash)
    if (!key || !door.admits(key.areas)) return refused()
    userId = key.userId
    if (!rateLimit(`${door.bucket}-key:${key.id}`, door.perKeyPerMinute, 60_000, MEMORY_ONLY)) return tooManyRequests()

    const early = await door.beforeAccount?.()
    if (early) return early

    const user = await repo.getUserById(key.userId)
    if (!user?.isActive) return refused()
    await repo.touchAssistantKeyLastUsed(key.userId, key.id)

    return await handle({ repo, key, user })
  } catch (err) {
    // Not a 401: a lookup that failed says nothing about the key.
    logError(`${door.logTag} request failed`, err)
    reportServerError(redactedFault(door.faultLabel, err), { userId: userId, url: door.url })
    return NextResponse.json({ error: 'Unavailable, try again' }, { status: 503 })
  }
}
