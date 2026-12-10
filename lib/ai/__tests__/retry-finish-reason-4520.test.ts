// #4520 — which stopped replies are worth a second request. Every error here is thrown by the real
// `ai` package reading a reply from the fake Gemini (`@ai-sdk/google` 3.0.86 maps the finish reason).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateObject, NoObjectGeneratedError } from 'ai'
import { z } from 'zod'
import { google } from '@ai-sdk/google'
import { gemini, text, type GeminiReply } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { isRetryableObjectError } from '@/lib/ai/retry'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())

beforeEach(() => gemini.reset())

/** A reply whose only candidate carries `finishReason` and, optionally, some text. */
const stopped = (finishReason: string, body?: string): GeminiReply => ({
  json: {
    candidates: [{ finishReason, ...(body === undefined ? {} : { content: { role: 'model', parts: [{ text: body }] } }) }],
    usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
  },
})

async function thrownBy(reply: GeminiReply): Promise<unknown> {
  gemini.script(reply)
  try {
    await generateObject({ model: google('gemini-test'), schema: z.object({ title: z.string() }), prompt: 'x', maxRetries: 0 })
  } catch (err) {
    return err
  }
  throw new Error('the call was expected to fail')
}

describe('isRetryableObjectError on replies the real SDK refused', () => {
  // Google's own words for "this prompt was refused", all mapped to `content-filter`.
  for (const reason of ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']) {
    it(`${reason} with no content is not retried`, async () => {
      const err = await thrownBy(stopped(reason))
      expect(NoObjectGeneratedError.isInstance(err)).toBe(true)
      expect((err as NoObjectGeneratedError).finishReason).toBe('content-filter')
      expect(isRetryableObjectError(err)).toBe(false)
    })
  }

  it('a content-filter stop that left partial text is not retried either', async () => {
    const err = await thrownBy(stopped('SAFETY', '{"title":'))
    expect(isRetryableObjectError(err)).toBe(false)
  })

  // Kept as today: not provably the same second answer.
  for (const [reason, unified] of [['OTHER', 'other'], ['MALFORMED_FUNCTION_CALL', 'error']] as const) {
    it(`${reason} with no content is still retried`, async () => {
      const err = await thrownBy(stopped(reason))
      expect((err as NoObjectGeneratedError).finishReason).toBe(unified)
      expect(isRetryableObjectError(err)).toBe(true)
    })
  }

  it('MAX_TOKENS (a cut-off reply, text that does not parse) is still retried', async () => {
    const err = await thrownBy(stopped('MAX_TOKENS', '{"title":"Upper bo'))
    expect((err as NoObjectGeneratedError).finishReason).toBe('length')
    expect(isRetryableObjectError(err)).toBe(true)
  })

  it('text that does not parse is still retried', async () => {
    const err = await thrownBy(text('Sorry, I cannot help with that.'))
    expect((err as NoObjectGeneratedError).finishReason).toBe('stop')
    expect(isRetryableObjectError(err)).toBe(true)
  })

  it('text that parses and misses the schema is still retried', async () => {
    const err = await thrownBy(text({ title: 42 }))
    expect((err as NoObjectGeneratedError).finishReason).toBe('stop')
    expect(isRetryableObjectError(err)).toBe(true)
  })

  it('a missing candidate and a blocked prompt are not NoObjectGeneratedError, and stay unretried', async () => {
    const empty = await thrownBy({ json: { candidates: [], usageMetadata: { totalTokenCount: 1 } } })
    expect(NoObjectGeneratedError.isInstance(empty)).toBe(false)
    expect(isRetryableObjectError(empty)).toBe(false)
    const blocked = await thrownBy({ json: { promptFeedback: { blockReason: 'SAFETY', safetyRatings: [] }, usageMetadata: { totalTokenCount: 1 } } })
    expect(isRetryableObjectError(blocked)).toBe(false)
  })

  it('rate limits and 5xx are still retried', async () => {
    expect(isRetryableObjectError(await thrownBy({ status: 429, json: { error: { code: 429, message: 'slow down', status: 'RESOURCE_EXHAUSTED' } } }))).toBe(true)
    expect(isRetryableObjectError(await thrownBy({ status: 503, json: { error: { code: 503, message: 'busy', status: 'UNAVAILABLE' } } }))).toBe(true)
  })
})
