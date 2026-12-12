import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError, NoObjectGeneratedError } from 'ai'
import { withAiRetry, isRetryableAiError, isRetryableObjectError } from '@/lib/ai/retry'

const reportServerError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/observability', () => ({ reportServerError }))
beforeEach(() => { reportServerError.mockClear() })

const noSleep = () => Promise.resolve()

function apiError(statusCode: number, message = `status ${statusCode}`) {
  return new APICallError({
    message,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
  })
}

function noObjectError() {
  return new NoObjectGeneratedError({
    message: 'schema mismatch',
    response: { id: 'r1', timestamp: new Date(), modelId: 'test-model' },
    usage: {
      inputTokens: 0,
      inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outputTokens: 0,
      outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
      totalTokens: 0,
    },
    finishReason: 'stop',
  })
}

describe('isRetryableAiError', () => {
  it('is true for 429 and 5xx APICallErrors', () => {
    expect(isRetryableAiError(apiError(429))).toBe(true)
    expect(isRetryableAiError(apiError(500))).toBe(true)
    expect(isRetryableAiError(apiError(503))).toBe(true)
  })
  it('is false for 4xx (non-429) and plain errors', () => {
    expect(isRetryableAiError(apiError(400))).toBe(false)
    expect(isRetryableAiError(new Error('boom'))).toBe(false)
  })
  it('is false for a 429 that says the balance or quota is spent (issue 2995)', () => {
    expect(isRetryableAiError(apiError(429, 'Your prepayment credits are depleted.'))).toBe(false)
    expect(isRetryableAiError(apiError(429, 'You exceeded your current quota.'))).toBe(false)
  })
})

describe('isRetryableObjectError', () => {
  it('additionally accepts NoObjectGeneratedError', () => {
    expect(isRetryableObjectError(noObjectError())).toBe(true)
    expect(isRetryableObjectError(new Error('boom'))).toBe(false)
  })
})

describe('withAiRetry', () => {
  it('retries once on a retryable error then succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(apiError(429))
      .mockResolvedValueOnce('ok')
    await expect(withAiRetry(fn, { sleep: noSleep })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })
  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('bad request'))
    await expect(withAiRetry(fn, { sleep: noSleep })).rejects.toThrow('bad request')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('gives up after the second failure', async () => {
    const fn = vi.fn().mockRejectedValue(apiError(500))
    await expect(withAiRetry(fn, { sleep: noSleep })).rejects.toThrow()
    expect(fn).toHaveBeenCalledTimes(2)
  })
  it('waits a jittered delay before retrying', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined)
    const fn = vi.fn().mockRejectedValueOnce(apiError(429)).mockResolvedValueOnce('ok')
    await withAiRetry(fn, { sleep, baseDelayMs: 100, jitterMs: 50 })
    expect(sleep).toHaveBeenCalledTimes(1)
    const ms = sleep.mock.calls[0][0] as number
    expect(ms).toBeGreaterThanOrEqual(100)
    expect(ms).toBeLessThanOrEqual(150)
  })

  // #4523. What is reported, and with what.
  describe('what is reported', () => {
    it('with no reportContext, reports the failure with one argument', async () => {
      const err = apiError(500)
      await expect(withAiRetry(vi.fn().mockRejectedValue(err), { sleep: noSleep })).rejects.toBe(err)
      expect(reportServerError).toHaveBeenCalledTimes(1)
      expect(reportServerError.mock.calls[0]).toEqual([err])
    })
    it('with a reportContext, passes it through', async () => {
      const err = apiError(500)
      const reportContext = { userId: 'user-1', url: 'ai:sample' }
      await expect(withAiRetry(vi.fn().mockRejectedValue(err), { sleep: noSleep, reportContext })).rejects.toBe(err)
      expect(reportServerError).toHaveBeenCalledTimes(1)
      expect(reportServerError.mock.calls[0]).toEqual([err, reportContext])
    })
    it('does not report a failure the person walked out on', async () => {
      const client = new AbortController()
      const gone = new DOMException('This operation was aborted', 'AbortError')
      const fn = vi.fn().mockRejectedValueOnce(apiError(503)).mockImplementationOnce(async () => { client.abort(); throw gone })
      await expect(withAiRetry(fn, { sleep: noSleep, abortSignal: client.signal, reportContext: { url: 'ai:sample' } })).rejects.toBe(gone)
      expect(reportServerError).not.toHaveBeenCalled()
    })
  })
})
