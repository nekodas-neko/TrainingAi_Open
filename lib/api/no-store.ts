import { NextResponse } from 'next/server'
import { withReadLimit } from '@/lib/api/read-limit'

const NO_STORE = 'private, no-store'

/**
 * #2300. Every answer the trainer routes give, errors included, carries `Cache-Control: private,
 * no-store`. A 403/404 about a relationship names who trains whom; a shared cache or the WebView's
 * own must not keep it. One helper so a route cannot remember it for the 200 and forget it for the
 * 401, 429 or 413 it returns three lines earlier.
 */
export function noStore<T extends Response>(res: T): T {
  res.headers.set('Cache-Control', NO_STORE)
  return res
}

/** `NextResponse.json` with the no-store header. */
export function noStoreJson(body: unknown, init: { status?: number } = {}): NextResponse {
  return noStore(NextResponse.json(body, init))
}

/** An empty answer (a 204) with the no-store header. */
export function noStoreEmpty(status = 204): NextResponse {
  return noStore(new NextResponse(null, { status }))
}

/**
 * #4932. A response that already names its own `Cache-Control` keeps it; one that names none gets
 * `private, no-store`. Falls back to a copy when the headers are frozen (`Response.redirect`).
 */
function noStoreUnlessSet<T extends Response>(res: T): T {
  if (res.headers.has('Cache-Control')) return res
  try {
    res.headers.set('Cache-Control', NO_STORE)
    return res
  } catch {
    const copy = new Response(res.body, res)
    copy.headers.set('Cache-Control', NO_STORE)
    return copy as T
  }
}

/**
 * Wraps a route handler so every answer it returns (the 401, 429 and 400 as much as the 200) carries
 * `Cache-Control: private, no-store`. A GET route exports `withNoStore(handler)` rather than
 * remembering the header on each early return; an answer that already names its own `Cache-Control`
 * keeps it, the wrapper only fills the gap; `scripts/check-api-no-store.js` requires every GET to be
 * exported this way (#4939). It does not catch a throw: that is `withFaultAnswers`, which applies
 * this to what it returns. Around it the order is `withNoStore(withFaultAnswers(url, handler))`.
 *
 * #4991: being the one wrapper every GET passes through, it also holds the per-account read limit
 * (`lib/api/read-limit.ts`). Only a GET request counts; a write wrapped in this is untouched.
 */
export function withNoStore<A extends unknown[], R extends Response>(
  handler: (...args: A) => Promise<R> | R,
): (...args: A) => Promise<R> {
  return async (...args: A) => noStoreUnlessSet(await withReadLimit(args[0], async () => handler(...args)))
}
