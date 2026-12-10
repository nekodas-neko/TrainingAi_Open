import { APICallError, NoObjectGeneratedError } from 'ai'
import { reportServerError } from '@/lib/observability'
import { isAiBillingError } from '@/lib/ai/provider-paused'
import { isPersonLeaving } from '@/lib/ai/person-left'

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
export function isRetryableObjectError(err: unknown): boolean {
  return isRetryableAiError(err) || NoObjectGeneratedError.isInstance(err)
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
  if (typeof err === 'object' && err !== null && reported.has(err)) return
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
