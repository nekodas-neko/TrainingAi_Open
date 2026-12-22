// #4500 — a fake Gemini at the HTTP layer. No model call is ever made.
//
// Every route test used to replace `ai` or `@/lib/ai/instrument`, so nothing in CI ran the real SDK's
// reading of a Gemini reply. This fake replaces only `fetch`: the real `ai` package, the real
// `@ai-sdk/google` provider (request building and response parsing), `lib/ai/instrument.ts`,
// `lib/ai/retry.ts`, the deadline and the route all run.
//
// Wire shapes are read from the installed `@ai-sdk/google` 3.0.86, `dist/index.mjs`: `responseSchema`
// (the `generateContent` reply, ~line 2454), `chunkSchema` (one `streamGenerateContent?alt=sse` event,
// ~line 2480) and `getContentSchema` (a part: `text`, `functionCall` with `args` / `partialArgs` /
// `willContinue`, ~line 2365).
//
// Wiring, in the test file (vi.mock is hoisted, so it has to be written there):
//
//   vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
//   import { gemini, text, ... } from '@/lib/ai/__tests__/helpers/fake-gemini'
//   beforeEach(() => gemini.reset())
//
// Scripting a sequence — one entry per request the SDK makes, in order; the last entry repeats
// when the script runs out, so a single-entry script answers every request the same way:
//
//   gemini.script(
//     functionCall('lookup', { id: 1 }),   // request 1: the model calls a tool
//     text('Here you go.'),                // request 2: after the tool result, the answer
//   )
//
// A reply works for both URLs: for `generateContent` it is sent as one JSON body, for
// `streamGenerateContent` as server-sent events. A reply can also be a hostile one (see the builders
// below). `gemini.requests` records every request that reached the fake, so a test can count them.

export interface GeminiRequest {
  url: string
  stream: boolean
  body: Record<string, unknown>
  /** The status the fake answered with (200 unless the reply said otherwise), set once it has chosen the reply. */
  status?: number
}

/** What the fake answers one request with. Build one with the helpers below rather than by hand. */
export interface GeminiReply {
  /** HTTP status; 200 when omitted. */
  status?: number
  headers?: Record<string, string>
  /** The `generateContent` body, and, for a stream, the one SSE event when `events` is not given. */
  json?: unknown
  /** A raw body, sent as is (invalid JSON, an HTML error page). */
  raw?: string
  /** For `streamGenerateContent`: one SSE event per entry. */
  events?: unknown[]
  /** For a stream: stop the body after `events` without a finish event, and error the connection. */
  cutStream?: boolean
  /** Never answer (aborts honoured). */
  hang?: boolean
}

const USAGE = { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 }

function candidate(parts: unknown[], finishReason: string | undefined = 'STOP') {
  return { content: { role: 'model', parts }, ...(finishReason ? { finishReason } : {}) }
}

/** A good reply: the model says `value` (an object is sent as JSON text, as a structured-output call receives it). */
export function text(value: unknown): GeminiReply {
  const t = typeof value === 'string' ? value : JSON.stringify(value)
  const body = { candidates: [candidate([{ text: t }])], usageMetadata: USAGE }
  return { json: body }
}

/** A good reply that is one tool call, as the Coach receives it. */
export function functionCall(name: string, args: unknown): GeminiReply {
  return { json: { candidates: [candidate([{ functionCall: { name, args } }])], usageMetadata: USAGE } }
}

/** A reply the model sent in several pieces (the stream cuts at piece `cutAfter`; none given: it finishes). */
export function textInPieces(pieces: string[]): GeminiReply {
  return {
    events: [
      ...pieces.map((t, i) => ({ candidates: [{ content: { role: 'model', parts: [{ text: t }] }, ...(i === pieces.length - 1 ? { finishReason: 'STOP' } : {}) }], ...(i === pieces.length - 1 ? { usageMetadata: USAGE } : {}) })),
    ],
  }
}

// ── Hostile replies ───────────────────────────────────────────────────────────

/** HTTP 200 with a present but empty `candidates: []`. */
export const emptyCandidates = (): GeminiReply => ({ json: { candidates: [], usageMetadata: USAGE } })

/** The text Gemini wrote matched published text: no content, `finishReason: RECITATION`, with the
 *  citation Google attaches. The provider maps it to `content-filter`, like a safety stop (#4520). */
export const recitation = (): GeminiReply => ({
  json: { candidates: [{ finishReason: 'RECITATION', finishMessage: 'Quoted from a source', citationMetadata: { citations: [{ startIndex: 0, endIndex: 20, uri: 'https://example.com/x' }] } }], usageMetadata: USAGE },
})

/** The model stopped for safety: a candidate with no content and `finishReason: SAFETY`. */
export const safetyStop = (): GeminiReply => ({
  json: { candidates: [{ finishReason: 'SAFETY', safetyRatings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', probability: 'HIGH', blocked: true }] }], usageMetadata: USAGE },
})

/**
 * A candidate with no `content` and a finish reason that is not a safety stop (Google also sends
 * `OTHER`, `RECITATION`, `PROHIBITED_CONTENT` this way).
 */
export const noContent = (): GeminiReply => ({
  json: { candidates: [{ finishReason: 'OTHER' }], usageMetadata: USAGE },
})

/**
 * The prompt was refused, as Google documents it: `promptFeedback.blockReason` and NO `candidates`
 * key at all. (`generateContent`'s response schema in `@ai-sdk/google` 3.0.86 requires `candidates`,
 * so the SDK refuses this body as an invalid response; the stream chunk schema makes it optional.)
 */
export const promptBlocked = (): GeminiReply => ({
  json: { promptFeedback: { blockReason: 'SAFETY', safetyRatings: [] }, usageMetadata: { promptTokenCount: 11, totalTokenCount: 11 } },
})

/** JSON text that stops in the middle, finish reason MAX_TOKENS. */
export const truncatedJson = (): GeminiReply => ({
  json: { candidates: [candidate([{ text: '{"title":"Upper body","items":[{"name":"Bench' }], 'MAX_TOKENS')], usageMetadata: USAGE },
})

/** Valid JSON of the wrong shape: every field the wrong type. */
export const wrongTypes = (): GeminiReply => text({ title: 42, items: 'not a list', muscles: { role: [] }, equipment: null, meals: false })

/** Text that is not JSON at all. */
export const notJson = (): GeminiReply => text('Sorry, I cannot help with that.')

/** HTTP 429 with a retry-after. */
export const rateLimited = (retryAfterSeconds = 1): GeminiReply => ({
  status: 429,
  headers: { 'retry-after': String(retryAfterSeconds) },
  json: { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } },
})

/** HTTP 429 that says the prepaid balance is spent (`lib/ai/provider-paused.ts`). */
export const billing429 = (): GeminiReply => ({
  status: 429,
  json: { error: { code: 429, message: 'Your prepaid credits are depleted. Please go to AI Studio to manage your project and billing.', status: 'RESOURCE_EXHAUSTED' } },
})

/** HTTP 500. */
export const serverError = (): GeminiReply => ({
  status: 500,
  json: { error: { code: 500, message: 'An internal error has occurred.', status: 'INTERNAL' } },
})

/**
 * A stream that dies in the middle of a tool call: an event that opens `functionCall` with
 * `willContinue: true`, then the connection errors.
 */
export const streamCutInToolCall = (name = 'lookup'): GeminiReply => ({
  events: [{ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, willContinue: true, partialArgs: [{ jsonPath: '$.id', stringValue: 'ab', willContinue: true }] } }] } }] }],
  cutStream: true,
})

/** The connection is accepted and nothing is ever answered (an abort is honoured). The 30 s deadline is what ends it. */
export const hang = (): GeminiReply => ({ hang: true })

// ── The fake itself ───────────────────────────────────────────────────────────

class FakeGemini {
  requests: GeminiRequest[] = []
  private replies: GeminiReply[] = []
  /** Requests seen when the current script was set: the script is read from there, so a script set mid-run starts at its first entry. */
  private base = 0

  reset(): void {
    this.requests = []
    this.replies = []
    this.base = 0
  }

  /** The answers, one per request in order; the last repeats. */
  script(...replies: GeminiReply[]): void {
    this.replies = replies
    this.base = this.requests.length
  }

  private next(index: number): GeminiReply {
    if (this.replies.length === 0) throw new Error('fake Gemini: a request arrived but no reply was scripted (gemini.script(...))')
    return this.replies[Math.min(index - this.base, this.replies.length - 1)]
  }

  /** The `fetch` to hand the provider. */
  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const stream = url.includes(':streamGenerateContent')
    if (!stream && !url.includes(':generateContent')) {
      throw new Error(`fake Gemini: unexpected URL ${url} — only generateContent and streamGenerateContent are faked`)
    }
    const index = this.requests.length
    const record: GeminiRequest = { url, stream, body: JSON.parse(String(init?.body ?? '{}')) }
    this.requests.push(record)
    const reply = this.next(index)
    record.status = reply.hang ? undefined : reply.status ?? 200
    if (reply.hang) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    }
    const status = reply.status ?? 200
    if (reply.raw !== undefined) return new Response(reply.raw, { status, headers: reply.headers })
    if (!stream || status !== 200) {
      const body = reply.json ?? (reply.events ? reply.events[0] : {})
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...reply.headers } })
    }
    const events = reply.events ?? [reply.json]
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const e of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\r\n\r\n`))
        if (reply.cutStream) controller.error(new TypeError('terminated'))
        else controller.close()
      },
    })
    return new Response(body, { status, headers: { 'content-type': 'text/event-stream', ...reply.headers } })
  }
}

export const gemini = new FakeGemini()

/** The module `vi.mock('@ai-sdk/google', ...)` returns: the real package with `google` pointed at the fake. */
export async function fakeGoogleModule() {
  const real = await vi_importActual()
  return { ...real, google: real.createGoogleGenerativeAI({ apiKey: 'test-key-not-used', fetch: gemini.fetch as typeof fetch }) }
}

async function vi_importActual(): Promise<typeof import('@ai-sdk/google')> {
  const { vi } = await import('vitest')
  return vi.importActual<typeof import('@ai-sdk/google')>('@ai-sdk/google')
}
