/**
 * #4466. What a model route answers when the request's own signal fired while it waited: the person
 * left (closed the screen, or the app went away), so nobody reads this. It is not a failure, so the
 * route returns it before it reports the error or builds its 5xx. 499 is the status the web calls
 * "client closed request".
 */
export function personLeftResponse(): Response {
  return new Response(null, { status: 499, headers: { 'Cache-Control': 'private, no-store' } })
}
