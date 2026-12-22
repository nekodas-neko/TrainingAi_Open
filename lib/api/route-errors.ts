import { NextResponse } from 'next/server'
import { z, type ZodError } from 'zod'
import { isBusyError, isNotFoundError, isUserFacingError } from '@trainingai/shared/errors'
import { isUuid } from '@trainingai/shared/validation/uuid'

/**
 * Q-463 — the single mapper at the route boundary.
 *
 * One place, not sixteen call sites each remembering: the repository throws a typed error and this
 * turns it into a status. Anything it does not recognise is re-thrown unchanged, so a genuine bug
 * still reaches `onRequestError` and `error_events` — the point is to clear correctly-refused
 * requests out of that table, not to swallow failures.
 *
 * The body is always `{ error }`. Four of the five routes this fixes returned an **empty** body, so
 * a client calling `res.json()` threw a parse exception on top of the failure and never rendered its
 * error state.
 */
export function routeErrorResponse(err: unknown): NextResponse {
  // Q-320's typed refusal belongs here too, or a `UserFacingError` thrown inside `withRouteErrors`
  // rethrows into Next's default handler and answers 500 — the exact failure this helper exists to
  // stop, one error type later.
  if (isUserFacingError(err)) return NextResponse.json({ error: err.message }, { status: err.status })
  if (isNotFoundError(err)) {
    // The message, not the bare label: `new NotFoundError('Supplement')` reads "Supplement not
    // found", which matches what the routes already answering correctly say.
    return NextResponse.json({ error: err.message }, { status: 404 })
  }
  throw err
}

/** Wraps a handler body so a typed repository error becomes a status and everything else
 *  propagates. Sugar over `try { … } catch (err) { return routeErrorResponse(err) }`, for the routes
 *  with no catch of their own — four of the five had none. */
export async function withRouteErrors(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run()
  } catch (err) {
    return routeErrorResponse(err)
  }
}

/**
 * The one answer to a caught error in a write route (Q-320).
 *
 * A `UserFacingError` carries a message someone wrote for the user and the status they chose, so it
 * is echoed. Everything else is a fault: the client gets `fallback`, and the detail stays in the log
 * and in `reportServerError`, which already have it. Callers report the fault themselves — this
 * helper must not decide what is worth reporting.
 */
export function refusalResponse(err: unknown, fallback: string): NextResponse {
  if (isNotFoundError(err)) return NextResponse.json({ error: err.message }, { status: 404 })
  // #4098: a busy answer says so (`busy: true`, like the Coach and transition routes), so a queued native
  // write retries it with its normal backoff instead of counting it as a refusal.
  if (isBusyError(err)) return NextResponse.json({ error: err.message, busy: true }, { status: err.status })
  if (isUserFacingError(err)) return NextResponse.json({ error: err.message }, { status: err.status })
  return NextResponse.json({ error: fallback }, { status: 500 })
}

/**
 * #4021: Postgres cancelled a statement at the pool's `statement_timeout` (code 57014). A rename that
 * sat on a row lock that long rolled back whole; to the caller it is "busy, try again", not a fault.
 * Drizzle wraps driver errors, so the code is looked for on the error and down its `cause` chain.
 */
export function isStatementTimeout(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '57014') return true
  }
  return false
}

/**
 * #4080: a Coach apply that gave up waiting for a lock. 55P03 is `lock_timeout` (the bounded wait in
 * `lib/coach/lock-wait.ts`), 57014 the pool's `statement_timeout` for a wait that ran past it anyway.
 * #4082: and 40P01, Postgres ending a lock cycle by cancelling this side: its transaction is rolled back
 * whole, the same "nothing was written, send it again" as the others. Same cause-chain walk as
 * `isStatementTimeout`.
 */
export function isLockWaitTimeout(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code
    if (code === '55P03' || code === '57014' || code === '40P01') return true
  }
  return false
}

/**
 * #4082: Postgres chose this side as the victim of a deadlock (40P01). The statement and the transaction
 * around it are rolled back. Whether anything EARLIER committed is up to who wrapped it: only a caller that
 * holds one transaction around the whole write (a Coach lift apply, a weekly check-in save) can say "nothing
 * was written".
 */
export function isDeadlock(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '40P01') return true
  }
  return false
}

/**
 * #4080: only the bounded lock wait's own timeout (55P03), never the statement timeout. For a Coach
 * handler that is not wrapped in a transaction, 55P03 means the wait failed before any write, while a
 * 57014 can land after one.
 */
export function isBoundedLockTimeout(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '55P03') return true
  }
  return false
}

/** The 409 a rename answers when it timed out waiting for a lock; nothing was changed. */
export function renameBusyResponse(): NextResponse {
  return NextResponse.json({ error: 'The exercise is busy right now. Nothing was changed; try the rename again in a moment.' }, { status: 409 })
}

/** True when `refusalResponse` will echo the error rather than hide it — for callers deciding
 *  whether a fault is worth reporting. A refused request is not a fault. */
export function isRefusal(err: unknown): boolean {
  return isNotFoundError(err) || isUserFacingError(err)
}

// The guard moved to `@trainingai/shared/validation/uuid` so the repository layer can use it without
// importing this module, which pulls in `next/server` (RV-32). Re-exported so existing call sites
// keep working unchanged.
export { isUuid }

/**
 * The guard every dynamic `[id]` route runs before its id reaches the repository (Q-482).
 *
 * Returns the 400 to send, or null to proceed — `const bad = invalidUuidResponse(id); if (bad)
 * return bad`. Measured across all 30 dynamic route files: **21 route/method pairs answered 5xx**
 * on `not-a-uuid` while answering a well-formed-but-missing id correctly, which is what makes it a
 * missing input guard rather than a broken route.
 *
 * **400, not 404.** A malformed id means the request is malformed, and it is not a disclosure
 * question: UUID syntax is public — anyone can apply the same regex — so answering 400 for
 * "not a UUID" and 404 for "no such UUID" distinguishes nothing an attacker could not already tell.
 * That is a different case from `errors.ts`'s ownership rule, where 403-vs-404 WOULD be an oracle.
 *
 * The message is the same for every route and names no column or table — the detail belongs in the
 * log. Same reasoning as `refusalResponse`.
 */
export function invalidUuidResponse(id: unknown): NextResponse | null {
  return isUuid(id) ? null : NextResponse.json({ error: 'Invalid id' }, { status: 400 })
}

/**
 * The same guard for a route whose key is a `bigserial`, not a uuid (BF-53).
 *
 * **This exists because the sweep that added `invalidUuidResponse` across the 30 dynamic routes
 * applied it to two whose ids are integers**, and a decimal id can never match a UUID regex — so
 * `/api/scale-ble/pending/[id]/{confirm,dismiss}` returned `400 Invalid id` for **every real
 * request**, and the whole pending weigh-in triage was dead in production. A reading that was not
 * the owner's could not be dismissed and one that was could not be confirmed. Both routes already
 * carried the correct `Number.isInteger` check on the next line, unreachable underneath the wrong
 * one — which is the tell that someone knew the key was numeric.
 *
 * So the point of this helper is not the four lines it saves. It is that the next sweep over
 * `[id]` routes finds a numeric key already guarded, and by a name that says so.
 *
 * Returns `{ ok: true, id }` so the caller cannot forget to parse, or the 400 to send.
 * `/^\d+$/` rather than `Number.isInteger(Number(x))`: the latter accepts `'1e3'`, `'0x10'` and
 * `' 41 '` as ids, which a `bigserial` column never produces. Same 400-not-404 reasoning as
 * `invalidUuidResponse` above — a malformed id is a malformed request, and integer syntax discloses
 * nothing.
 */
export function numericRouteId(id: unknown): { ok: true; id: number } | { ok: false; response: NextResponse } {
  if (typeof id === 'string' && /^\d+$/.test(id)) {
    const parsed = Number(id)
    if (Number.isSafeInteger(parsed) && parsed > 0) return { ok: true, id: parsed }
  }
  return { ok: false, response: NextResponse.json({ error: 'Invalid id' }, { status: 400 }) }
}

/**
 * The one answer to a body that failed Zod validation (LA-70).
 *
 * `{ error: parsed.error.issues[0]?.message }` put the LIBRARY's phrasing on screen — live, a user
 * saw *"Too big: expected string to have <=80 characters"*. Nineteen sites across 18 routes did
 * this.
 *
 * **But dropping the message wholesale is also wrong**, which is the half worth stating: a message
 * someone wrote for the user is the one worth showing, and BF-129's equipment error is exactly that.
 * So the rule is not "hide everything" — it is *whose words are these*.
 *
 * **The obvious discriminator, `issue.code === 'custom'`, is not it.** Measured against zod 4.4.3:
 * `z.string().min(1, 'Name is required')` reports `code: 'too_small'` carrying the hand-written
 * message, so filtering on `custom` — which only ever matches `.refine`/`.superRefine` — silently
 * discards it. What actually separates the two is whether the message equals what Zod's own error
 * map would have produced for that issue, so that is what this asks.
 *
 * Two carve-outs, both in the safe direction:
 *
 *   · `invalid_type` and `unrecognized_keys` are **never** surfaced. They describe the request's
 *     SHAPE — a number arriving as a string, a key the schema does not know — which is a statement
 *     about the wire format and never something a user chose or can act on. `invalid_type` also
 *     cannot be compared reliably: the issue reaching a caller has lost its `input`, so the default
 *     map re-renders it as "received undefined" and every one of them would read as hand-written.
 *   · Anything that throws falls back. `z.core.locales` is not part of Zod's documented surface, so
 *     if a future version moves it the failure must be a generic message, never a leaked internal.
 */
export function invalidBodyResponse(error: ZodError, fallback = 'Invalid body'): NextResponse {
  return NextResponse.json({ error: userFacingIssueMessage(error) ?? fallback }, { status: 400 })
}

/** The message worth showing, or null when every issue is the library talking — the decision on its
 *  own, separated from the response so it can be tested as one. */
export function userFacingIssueMessage(error: ZodError): string | null {
  for (const issue of error.issues) {
    if (issue.code === 'invalid_type' || issue.code === 'unrecognized_keys') continue
    if (issue.message && !isZodDefaultWording(issue)) return issue.message
  }
  return null
}

/** Built once: `locales.en()` allocates a fresh map per call and this runs per issue. */
let defaultErrorMap: z.core.$ZodErrorMap | null | undefined

function isZodDefaultWording(issue: { message: string }): boolean {
  try {
    if (defaultErrorMap === undefined) defaultErrorMap = z.core.locales.en().localeError ?? null
    if (!defaultErrorMap) return true
    const rendered = defaultErrorMap(issue as never)
    // Anything we cannot render, we cannot prove is the user's — so it counts as the library's and
    // the caller falls back. The failure direction is deliberate: a generic message is a worse
    // answer than a written one, and a leaked internal is a worse answer than either.
    return typeof rendered !== 'string' || rendered === issue.message
  } catch {
    return true
  }
}

/**
 * The 429 every rate-limited route answers: the one body the AI and ingest routes already use, and
 * `private, no-store` like every other API response (#4600), so a refusal is never kept by a cache.
 */
export function tooManyRequests(): NextResponse {
  return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Cache-Control': 'private, no-store' } })
}
