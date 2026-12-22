import { APICallError, NoObjectGeneratedError } from 'ai'
import { reportServerError } from '@/lib/observability'
import { isAiBillingError } from '@/lib/ai/provider-paused'
import { isPersonLeaving } from '@/lib/ai/person-left'
import { isAiDailyLimit } from '@/lib/ai/daily-limit'

// Retryable = transient provider failures: rate limit or server error. A 429 that says the quota or
// balance is spent is neither, and retrying it only sends Google a second request that fails the same
// way (issue 2995: every scan made two during the October outage).
export function isRetryableAiError(err: unknown): boolean {
  if (isAiBillingError(err)) return false
  if (APICallError.isInstance(err)) {
    const status = err.statusCode
    return status === 429 || (status != null && status >= 500)
  }
  return false
}

// #4508. The SDK's own retry (`maxRetries`, `AI_SECTIONS[...].retries`, used by the streamed Coach) asks
// the error itself: `APICallError.isRetryable` is true for every 429, so a depleted balance was sent to
// Google three times. The same answer as above, handed to the SDK: a billing refusal comes back with
// `isRetryable: false` and nothing else changed (status, body, cause), so it is reported and shown as
// the "paused" notice exactly as before. Any other error, and a plain rate limit, is returned as it is.
// (ai@6.0.214, `_retryWithExponentialBackoff` in dist/index.mjs reads `error.isRetryable === true`;
// `APICallError` is in @ai-sdk/provider@3.0.12.)
export function refuseSdkRetryOnBilling<E>(err: E): E {
  if (!APICallError.isInstance(err) || !err.isRetryable || !isAiBillingError(err)) return err
  const copy = new APICallError({
    message: err.message,
    url: err.url,
    requestBodyValues: err.requestBodyValues,
    statusCode: err.statusCode,
    responseHeaders: err.responseHeaders,
    responseBody: err.responseBody,
    cause: err.cause,
    isRetryable: false,
    data: err.data,
  })
  if (err.stack) copy.stack = err.stack
  return copy as E
}

// generateObject additionally fails when the model's output doesn't satisfy the
// schema — a single re-roll usually fixes it on flash-lite.
//
// #4520. The SDK throws the same `NoObjectGeneratedError` for a schema miss and for a reply Gemini
// stopped (no text at all), and puts the unified finish reason on `.finishReason`
// (ai@6.0.214 dist/index.mjs: the class at ~241; thrown with no text at ~10760, on a parse failure at
// ~10438 and on a schema failure at ~10456, each with the reason set from
// `generateResult.finishReason.unified` at ~10803). `@ai-sdk/google@3.0.86` `mapGoogleGenerativeAIFinishReason`
// (dist/index.mjs:1422) maps SAFETY, RECITATION, BLOCKLIST, PROHIBITED_CONTENT, SPII and IMAGE_SAFETY to
// `content-filter`. Five of those are a refusal of this prompt: a second identical request is stopped
// the same way, so it is not sent. RECITATION is not: it says the text Gemini happened to write matched
// published text, and no object section sets a temperature, so a second request is a new draw that can
// pass (a recipe, an exercise description). The unified reason loses that distinction, so it is read
// from the raw reply the SDK keeps on the error (`response.body`). Every other reason keeps today's
// single re-roll:
//   - `stop`: the text did not parse or did not fit the schema; a re-roll usually fixes it.
//   - `length` (MAX_TOKENS): a cut-off reply reaches here as text that does not parse, which is a schema
//     miss like any other. The settings are the same but sampling is not, and the budget includes the
//     model's thinking, so a second reply can finish shorter. Not provably wasted, so it is kept.
//   - `other` (OTHER, or no reason) and `error` (MALFORMED_FUNCTION_CALL, which an object call has no
//     tools to cause): Google's own catch-alls, often transient. Unsure, so kept.
//   A candidate that is missing, and a `promptFeedback.blockReason` body, never become a
//   `NoObjectGeneratedError` (a TypeError and an APICallError with status 200), so they are not retried
//   either, as before.
/** Gemini's own finish reason for the first candidate, from the raw reply the SDK keeps on the error
 *  (the provider's parsed JSON, `response.body`, google dist/index.mjs ~1785; `generateObject` copies it
 *  onto every `NoObjectGeneratedError`). Only candidate 0: it is the only one the provider reads.
 *  Undefined when the reply is not kept or is not shaped as expected, and never throws: the caller then
 *  goes by the unified reason alone. */
function rawGeminiFinishReason(err: { response?: unknown }): unknown {
  try {
    const body = (err.response as { body?: { candidates?: { finishReason?: unknown }[] } } | undefined)?.body
    return Array.isArray(body?.candidates) ? body.candidates[0]?.finishReason : undefined
  } catch {
    return undefined
  }
}

export function isRetryableObjectError(err: unknown): boolean {
  if (isRetryableAiError(err)) return true
  if (!NoObjectGeneratedError.isInstance(err)) return false
  return err.finishReason !== 'content-filter' || rawGeminiFinishReason(err) === 'RECITATION'
}

// #4500. One failure, one `error_events` row. A call that failed twice is reported below, by this
// file; the route's own catch used to report the same error again, so a retried 5xx wrote two rows,
// and only the route's carried the user id. Errors reported here are remembered (weakly, by identity:
// the very object the SDK threw reaches the route's catch), and a caller reports through
// `reportAiFailure`, which skips what was already reported. So that the one row left is still the
// owner's, the caller hands its context down in `reportContext`.
type AiReportContext = NonNullable<Parameters<typeof reportServerError>[1]>
const reported = new WeakSet<object>()

function reportOnce(err: unknown, context?: AiReportContext): void {
  // #4631. The account's daily limit is the app refusing, not a failure.
  if (isAiDailyLimit(err)) return
  if (typeof err === 'object' && err !== null) reported.add(err)
  // The caller's user id goes on the row: `error_events` is read per owner (the release check, the
  // session-start reads), so a row with no user is a failure nobody is shown.
  if (context) reportServerError(err, context)
  else reportServerError(err)
}

/**
 * For a route's catch around an AI call: report the failure with the route's context (user id, url)
 * unless `withAiRetry` already reported this same error. A failure it did not report (a reply the SDK
 * could not read, a billing 429, anything thrown before or after the model call) is reported here.
 */
export function reportAiFailure(err: unknown, context?: Parameters<typeof reportServerError>[1]): void {
  if (isAiDailyLimit(err) || (typeof err === 'object' && err !== null && reported.has(err))) return
  reportServerError(err, context)
}

export interface AiRetryOptions {
  /** Who the call is for and which call it is, for the row this file writes when the call fails for good. */
  reportContext?: AiReportContext
  baseDelayMs?: number
  jitterMs?: number
  shouldRetry?: (err: unknown) => boolean
  sleep?: (ms: number) => Promise<void>
  /**
   * RV-70. Epoch ms after which no retry may START. The retry is skipped when the backoff alone
   * would carry it past this, which is what stops one jittered retry from turning a bounded call
   * into two of them.
   *
   * Skipping re-throws the ORIGINAL error rather than a timeout: a 429 that we chose not to retry
   * is still a 429, and reporting it as "ran out of time" would hide the rate limit from
   * `error_events`.
   */
  deadlineAt?: number
  now?: () => number
  /**
   * #4466. The signal of the person waiting on this call. When it has fired by the end of the
   * backoff, the retry is not started: nobody is left to read it and it would be billed. The FIRST
   * attempt's error is reported and re-thrown, the same terminal state as an exhausted budget, so
   * the provider's failure stays a failure and is not relabelled as the person leaving.
   */
  abortSignal?: AbortSignal
}

// Exactly one jittered retry. Callers pass maxRetries: 0 to the SDK call so the
// retry policy lives in one place instead of multiplying with the SDK's default 2.
export async function withAiRetry<T>(fn: () => Promise<T>, opts: AiRetryOptions = {}): Promise<T> {
  const {
    baseDelayMs = 1000,
    jitterMs = 500,
    shouldRetry = isRetryableAiError,
    sleep = ms => new Promise(r => setTimeout(r, ms)),
    deadlineAt,
    now = () => Date.now(),
    abortSignal,
    reportContext,
  } = opts
  try {
    return await fn()
  } catch (err) {
    if (!shouldRetry(err)) throw err
    const delay = baseDelayMs + Math.random() * jitterMs
    if (deadlineAt != null && now() + delay >= deadlineAt) {
      // Out of budget. Same terminal state as two exhausted attempts, so report it the same way.
      reportOnce(err, reportContext)
      throw err
    }
    await sleep(delay)
    if (abortSignal?.aborted) {
      reportOnce(err, reportContext)
      throw err
    }
    try {
      return await fn()
    } catch (retryErr) {
      // Both attempts exhausted — report before re-throwing so the caller's
      // own error handling is unaffected. No user context here (shared across
      // every AI route); error_events.user_id is nullable for exactly this case. A retry that the
      // person walked out on (#4466) is not a failure to report: the caller logs it as stopped.
      if (!isPersonLeaving(retryErr, abortSignal)) reportOnce(retryErr, reportContext)
      throw retryErr
    }
  }
}
