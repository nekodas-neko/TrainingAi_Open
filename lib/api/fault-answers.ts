import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { isLockWaitTimeout, isRefusal, refusalResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'

/**
 * #4689. Wraps a whole route handler so that nothing it throws reaches Next's own bare 500, which
 * carries no `Cache-Control` and no JSON body. A typed refusal keeps the status it already had; a
 * database that gave up waiting (statement or lock timeout, a deadlock) answers 503 with a retry
 * hint, and everything else is a fault: reported, answered 500. Every answer is `private, no-store`.
 *
 * `withRouteErrors` is not enough here: it re-throws anything it does not recognise, which is the
 * very bare 500 this exists to stop.
 */
export function withFaultAnswers<A extends unknown[]>(
  url: string,
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  const answering = withNoStore(handler)
  return async (...args: A) => {
    try {
      return await answering(...args)
    } catch (e: unknown) {
      if (isRefusal(e)) return noStore(refusalResponse(e, 'Request failed'))
      reportServerError(e, { url })
      if (isLockWaitTimeout(e)) {
        const res = noStoreJson({ error: 'Busy right now. Try again in a moment.' }, { status: 503 })
        res.headers.set('Retry-After', '5')
        return res
      }
      return noStoreJson({ error: 'Something went wrong' }, { status: 500 })
    }
  }
}

