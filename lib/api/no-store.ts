import { NextResponse } from 'next/server'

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
