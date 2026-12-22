import { sessionTokenFrom } from '@/lib/auth/session-token'
import { rateLimit, rateLimitRetryAfterSeconds, refundRateLimit } from '@/lib/rate-limit'

/**
 * #4991. The most GETs one account is answered in a minute, over all its devices together: a ceiling
 * on abuse for the database pool of 10, far above use. Counted from the clients, the heaviest thing
 * they do is the phone app's one-year history download, at most 564 reads run one after another; two
 * phones doing that at once is 1,128, and this is over five times it. A cold start, a resume or five
 * pulls to refresh are each under 150.
 */
export const READ_LIMIT_PER_MINUTE = 6000

const WINDOW_MS = 60_000
const MEMORY_ONLY = { memoryOnly: true }

/**
 * Who the request says it is, from the signed cookie or bearer token, with no database read. It only
 * picks the counter: whether the sign-in still stands is the handler's `auth()` to decide.
 */
async function accountOf(req: Request): Promise<string | null> {
  try {
    const token = await sessionTokenFrom(req.headers)
    return typeof token?.userId === 'string' ? token.userId : null
  } catch {
    return null
  }
}

/**
 * Runs a GET handler under the account's read limit. A request with no sign-in (a public route, or
 * one about to answer 401) and a write pass straight through. HEAD counts: Next answers it by
 * running the GET handler.
 */
export async function withReadLimit<R extends Response>(req: unknown, run: () => Promise<R>): Promise<R> {
  if (!(req instanceof Request) || (req.method !== 'GET' && req.method !== 'HEAD')) return run()
  const userId = await accountOf(req)
  if (!userId) return run()

  const key = `api-read:${userId}`
  if (!rateLimit(key, READ_LIMIT_PER_MINUTE, WINDOW_MS, MEMORY_ONLY)) {
    // A refusal stands in for whatever the handler would have answered, so it takes its type.
    return Response.json({ error: 'Too many requests' }, {
      status: 429,
      headers: { 'Retry-After': String(rateLimitRetryAfterSeconds(key, WINDOW_MS)) },
    }) as Response as R
  }
  const res = await run()
  // A token the handler refused (signed out, or cut off) does not spend the account's reads.
  if (res.status === 401) refundRateLimit(key, WINDOW_MS, MEMORY_ONLY)
  return res
}
