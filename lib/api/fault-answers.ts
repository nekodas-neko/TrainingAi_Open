import { AsyncLocalStorage } from 'node:async_hooks'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { isLockWaitTimeout, isRefusal, refusalResponse } from '@/lib/api/route-errors'
import { reportServerError } from '@/lib/observability'

const faultPerson = new AsyncLocalStorage<{ userId?: string }>()

/**
 * #5242. Says whose request this is, so a fault that reaches the wrapper is recorded under them.
 * Every handler wrapped by `withFaultAnswers` calls it once it has the signed-in id. The wrapper
 * does not sign in again itself: with the database down that would only delay the 500.
 */
export function nameFaultPerson(userId: string): void {
  const person = faultPerson.getStore()
  if (person) person.userId = userId
}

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
    const person: { userId?: string } = {}
    try {
      return await faultPerson.run(person, () => answering(...args))
    } catch (e: unknown) {
      if (isRefusal(e)) return noStore(refusalResponse(e, 'Request failed'))
      reportServerError(e, { userId: person.userId, url })
      if (isLockWaitTimeout(e)) {
        const res = noStoreJson({ error: 'Busy right now. Try again in a moment.' }, { status: 503 })
        res.headers.set('Retry-After', '5')
        return res
      }
      return noStoreJson({ error: 'Something went wrong' }, { status: 500 })
    }
  }
}

