/**
 * #4466. What a model route answers when the request's own signal fired while it waited: the person
 * left (closed the screen, or the app went away), so nobody reads this. It is not a failure, so the
 * route returns it before it reports the error or builds its 5xx. 499 is the status the web calls
 * "client closed request".
 */
export function personLeftResponse(): Response {
  return new Response(null, { status: 499, headers: { 'Cache-Control': 'private, no-store' } })
}

/** The names an aborted request rejects with: fetch and the AI SDK (`AbortError`), Next.js (`ResponseAborted`). */
const LEAVE_ERROR_NAMES = new Set(['AbortError', 'ResponseAborted'])

/**
 * Whether `err` is the person leaving: their signal has fired AND the error is that abort. A 503,
 * a timeout or a bug that happens to be thrown after they left is not: it is still logged and
 * reported as what it is, or a real failure would hide behind every closed screen.
 */
export function isPersonLeaving(err: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && (err === signal.reason || (err instanceof Error && LEAVE_ERROR_NAMES.has(err.name)))
}
