import { logAiCall, type AiCallMeta } from './instrument'
import { noteAiBillingError } from './provider-paused'

/**
 * #4509. A connection that dies while the reply is being read is a failed read of the stream, not an
 * error chunk, so the `onError` in `loggedStreamText` never runs for it. The route that wraps the
 * stream (`withReadFailure`, lib/coach/step-limit.ts) calls the function this returns: one
 * `ai_call_log` row with `outcome = 'failed'`, timed from when this was created (create it just before
 * `loggedStreamText`). The person leaving is not this: the caller does not call it for an aborted request.
 */
export function streamReadFailureLogger(meta: AiCallMeta): (err: unknown) => void {
  const started = Date.now()
  return err => {
    logAiCall(meta, { latencyMs: Date.now() - started, outcome: 'failed' })
    noteAiBillingError(err)
  }
}
