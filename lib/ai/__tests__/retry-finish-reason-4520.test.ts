// #4520 — which stopped replies are worth a second request. Every error here is thrown by the real
// `ai` package reading a reply from the fake Gemini (`@ai-sdk/google` 3.0.86 maps the finish reason).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateObject, NoObjectGeneratedError } from 'ai'
import { z } from 'zod'
import { google } from '@ai-sdk/google'
import { gemini, text, type GeminiReply } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { isRetryableObjectError } from '@/lib/ai/retry'
import { loggedGenerateObject } from '@/lib/ai/instrument'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ insertAiCallLog: async () => {} }) }))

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
  for (const reason of ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']) {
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

  // RECITATION is about the text Gemini wrote, not the prompt: a new draw can pass, so it keeps its
  // re-roll. The SDK gives it the same unified reason as a refusal; the raw reply tells them apart.
  for (const body of [undefined, '{"title":'] as const) {
    it(`RECITATION ${body === undefined ? 'with no content' : 'that left partial text'} is still retried`, async () => {
      const err = await thrownBy(stopped('RECITATION', body))
      expect(NoObjectGeneratedError.isInstance(err)).toBe(true)
      expect((err as NoObjectGeneratedError).finishReason).toBe('content-filter')
      expect(isRetryableObjectError(err)).toBe(true)
    })
  }

  it('a content-filter error whose raw reply is missing or oddly shaped is not retried', () => {
    const make = (response: unknown) => new NoObjectGeneratedError({
      message: 'no object', text: undefined, response: response as never, usage: undefined as never, finishReason: 'content-filter',
    })
    for (const response of [undefined, {}, { body: null }, { body: 'RECITATION' }, { body: { candidates: 'RECITATION' } }, { body: { candidates: [] } }, { body: { candidates: [{}] } }, { body: { candidates: [{ finishReason: 'SAFETY' }, { finishReason: 'RECITATION' }] } }]) {
      expect(isRetryableObjectError(make(response)), JSON.stringify(response)).toBe(false)
    }
  })

  it('never throws on a raw reply that throws when read', () => {
    const trap = Object.defineProperty({}, 'body', { get() { throw new Error('unreadable') } })
    const err = new NoObjectGeneratedError({ message: 'no object', text: undefined, response: trap as never, usage: undefined as never, finishReason: 'content-filter' })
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

// The same rule where the routes use it: the shared logged call, with its real retry.
describe('a stopped reply through the logged object call', () => {
  const ask = () => loggedGenerateObject({ section: 'exercises-generate', userId: 'u-4520' }, (signal, settings) =>
    generateObject({ ...settings, abortSignal: signal, schema: z.object({ title: z.string() }), prompt: 'x' }))

  it('a RECITATION stop is asked again once, and the second reply is used', async () => {
    gemini.script(stopped('RECITATION'), text({ title: 'Second draw' }))
    expect((await ask()).object).toEqual({ title: 'Second draw' })
    expect(gemini.requests).toHaveLength(2)
  })

  it('a SAFETY stop is asked once: the good reply behind it is never requested', async () => {
    gemini.script(stopped('SAFETY'), text({ title: 'Never asked for' }))
    await expect(ask()).rejects.toSatisfy(e => NoObjectGeneratedError.isInstance(e))
    expect(gemini.requests).toHaveLength(1)
  })

  it('two RECITATION stops in a row end the call after two requests', async () => {
    gemini.script(stopped('RECITATION'), stopped('RECITATION'), text({ title: 'Never asked for' }))
    await expect(ask()).rejects.toSatisfy(e => NoObjectGeneratedError.isInstance(e))
    expect(gemini.requests).toHaveLength(2)
  })
})
