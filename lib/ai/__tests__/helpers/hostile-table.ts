// #4500 — the one shared table of hostile Gemini replies, run against a model route.
//
// A route's test file mocks only what is around it (auth, rate limit, the data layer) and the Google
// provider (`fakeGoogleModule`), then calls `runHostileTable` with how to call the route. The real
// `ai` package, `lib/ai/instrument.ts`, `lib/ai/retry.ts`, the deadline and the route all run.
//
// What every (route, reply) pair must show:
//   1. the route ANSWERS: a status and a JSON body with an `error` string, never a throw or a hang;
//   2. no more requests reached Gemini than the retry rules allow (see `expectedRequests`);
//   3. the `ai_call_log` write says `ok = false`, under the route's section;
//   4. nothing was saved that a good reply would have saved.
//
// Retry rules, from `lib/ai/retry.ts` and the section table in `lib/ai/instrument.ts`:
//   - an object call (`retries: 0` in the SDK) gets one jittered retry from `withAiRetry` when the
//     failure is a 429 or a 5xx, or (generateObject) a reply the schema refused, but not a reply Gemini stopped for safety (#4520);
//   - a billing 429 is never retried;
//   - anything else (a reply the SDK cannot read at all) is not retried.
import { expect, it, describe, vi } from 'vitest'
// Captured at import, before any test fakes the clock: the guards below must keep real time.
const realSetTimeout = globalThis.setTimeout
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
import { AI_SECTIONS, type AiSection } from '@/lib/ai/instrument'
import { AI_PAUSED_SIGNAL_PREFIX } from '@/lib/ai/provider-paused'
import { gemini, emptyCandidates, noContent, safetyStop, recitation, promptBlocked, truncatedJson, wrongTypes, notJson, rateLimited, billing429, serverError, streamCutInToolCall, hang, type GeminiReply } from './fake-gemini'

export type ReplyKind =
  | 'empty-candidates' | 'no-content' | 'safety-stop' | 'prompt-blocked' | 'truncated-json' | 'wrong-types' | 'not-json'
  | 'rate-limited' | 'server-error' | 'billing-429' | 'stream-cut-in-tool-call'

export const HOSTILE_REPLIES: Record<ReplyKind, () => GeminiReply> = {
  'empty-candidates': emptyCandidates,
  'no-content': noContent,
  'safety-stop': safetyStop,
  'prompt-blocked': promptBlocked,
  'truncated-json': truncatedJson,
  'wrong-types': wrongTypes,
  'not-json': notJson,
  'rate-limited': () => rateLimited(1),
  'server-error': serverError,
  'billing-429': billing429,
  'stream-cut-in-tool-call': () => streamCutInToolCall(),
}

export interface LoggedCall { section: string; ok: boolean }

export interface HostileRoute {
  /** A key of `AI_SECTIONS`. A new section without a table that names it fails `hostile-coverage-4500`. */
  section: AiSection
  /**
   * For a section that is a step inside another route's call and has a fallback (the top-up: its
   * failure leaves the meal as it was). The hostile reply is the SECOND request; `first` is the good
   * reply the route needs to get there. The route must still answer 200 with a usable body, the step's
   * own section must log `ok = false`, and the requests are the first plus what the retry rules allow.
   */
  degrades?: {
    /** The good reply the route needs before it reaches the step; omit when the step is the first call. */
    first?: GeminiReply
    check: (body: unknown) => void | Promise<void>
    /** What the route saves instead when the step fails (default: nothing). */
    savedCheck?: () => void
  }
  /** Names this table when a section has several (the scan's three modes). */
  label?: string
  /** `object`: a `generateObject` call (the one retry covers a refused reply too). `stream`: `streamText`. */
  kind: 'object' | 'stream'
  /** Reset the route's mocks, then call it with a request that reaches the model. */
  call: () => Promise<Response>
  /**
   * What the route saved: the names of the repository writes it made (`recordingRepository(...).writes()`),
   * not a guessed list. Compared before and after a hostile reply; a degrading route names its own
   * write in `degrades.savedCheck`.
   */
  saved: () => unknown
  /** The calls to `reportServerError` (the test mocks `@/lib/observability`): `mock.calls`. One failure is one report. */
  reports: () => unknown[][]
  /** The `insertAiCallLog` calls this test recorded. */
  logged: () => LoggedCall[]
  /** What a good reply is: the script, and the check on the route's answer. */
  good: { script: GeminiReply[]; check: (res: Response, body: unknown) => void | Promise<void> }
  /** false: a good reply saves nothing on this route (it only answers). */
  savesOnSuccess?: boolean
  /** What the route answers when the reply could not be used (default: any 4xx/5xx with an `error`). */
  failureStatus?: (kind: ReplyKind) => number[]
  /** Reply kinds that cannot reach this route, with why (a non-streaming route has no stream to cut). */
  notApplicable?: Partial<Record<ReplyKind, string>>
  /**
   * Stream routes only. A defect this table found and did not fix here. The pair's checks run and must
   * fail with the message in `fails` (the specific symptom, such as `expected 3 to be 1` requests), so
   * the row cannot pass because of some other breakage. When the defect is fixed the checks pass, the
   * row goes red, and the entry is removed. `issue` is the issue that holds the defect.
   */
  knownDefects?: Partial<Record<ReplyKind, { issue: string; fails: RegExp }>>
  /** Per-kind override of the request count, with the reason stated beside it in the route's file. */
  requests?: Partial<Record<ReplyKind, number>>
}

/**
 * Run `run` with `setTimeout` faked and moved on by a second every real millisecond, so a wait passes at
 * once: the SDK's own retry backoff (2 s, then 4 s, or the reply's `retry-after`) and the 30 s deadline
 * of a call that is never answered. The request count and the answer are what they would have been. Only
 * these two timers are faked, and the guards in this file use the real ones captured above.
 */
async function withFastTimers(run: () => Promise<void>): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pump = realSetInterval(() => vi.advanceTimersByTime(1000), 1)
  try { await run() } finally { realClearInterval(pump); vi.useRealTimers() }
}

/** How many requests may reach Gemini for this reply, by the retry rules above. */
export function expectedRequests(kind: ReplyKind, route: Pick<HostileRoute, 'kind' | 'section'>): number {
  const sdkRetries = AI_SECTIONS[route.section].retries
  if (route.kind === 'stream') {
    // The SDK's own retries (coach: 2, so up to three requests) on a 429 or 5xx; `withAiRetry` is not in a stream.
    if (kind === 'rate-limited' || kind === 'server-error') return 1 + sdkRetries
    return 1
  }
  switch (kind) {
    case 'billing-429': return 1
    // #4520. Gemini stopped the reply for safety (`finishReason: SAFETY`, which the Google provider maps
    // to `content-filter`): the same question would be stopped the same way, so it is asked once.
    case 'safety-stop': return 1
    // Replies the SDK cannot read at all: `candidates: []` dies as a bare TypeError in the SDK
    // (`@ai-sdk/google` index.mjs:1633, `response.candidates[0].content`); a blocked prompt has no
    // `candidates` key, which the response schema refuses (an APICallError with status 200). Neither is
    // a 429/5xx or a schema miss, so neither is retried. A candidate with no content and
    // `finishReason: OTHER` (`no-content`) reaches the SDK as an empty object reply and is re-rolled once.
    case 'empty-candidates': case 'prompt-blocked': return 1
    default: return 2 // 429 / 5xx retried once; a refused reply is re-rolled once
  }
}

/**
 * One (route, reply) pair of an object route's table. Exported so a test can run it against a stub
 * route and see it fail (`hostile-table-harness-4500.test.ts`): a table that cannot go red proves
 * nothing.
 */
export async function runHostileRow(route: HostileRoute, kind: ReplyKind): Promise<void> {
  gemini.script(HOSTILE_REPLIES[kind]())
  expect(route.saved()).toEqual([])
  const res = await route.call()
  expect(res.status).toBeGreaterThanOrEqual(400)
  if (route.failureStatus) expect(route.failureStatus(kind)).toContain(res.status)
  const body = await res.json() as { error?: unknown }
  expect(typeof body.error).toBe('string')
  expect(gemini.requests.length).toBe(route.requests?.[kind] ?? expectedRequests(kind, route))
  await vi.waitFor(() => expect(route.logged().length).toBeGreaterThan(0))
  expect(route.logged().every(l => l.ok === false && l.section === route.section)).toBe(true)
  expect(route.saved()).toEqual([])
  // One failure, one report: `retry.ts` reports what it retried, the route reports the rest, never both.
  expect(failureReports(route)).toBe(1)
}

/**
 * The reports of the failure itself. The hourly "provider paused" signal a billing 429 leaves under the
 * owner's id (`noteAiBillingError`) is a separate, deliberate row, not a second report of the failure.
 */
function failureReports(route: Pick<HostileRoute, 'reports'>): number {
  const failures = route.reports().filter(([err]) => !(err instanceof Error && err.message.startsWith(AI_PAUSED_SIGNAL_PREFIX)))
  // The row must be the person's: `error_events` is read per owner, so a report with no user id is a
  // failure the release check never sees. This holds for a retried failure too (`retry.ts` writes that one).
  for (const [, context] of failures) {
    expect(typeof (context as { userId?: unknown } | undefined)?.userId, 'the failure report carries the user id').toBe('string')
  }
  return failures.length
}

export function runHostileTable(route: HostileRoute): void {
  if (route.kind === 'stream') return runStreamTable(route)
  if (route.degrades) return runDegradingTable(route, route.degrades)
  const timeout = 12_000
  describe(`hostile Gemini replies: ${route.section}${route.label ? ` (${route.label})` : ''}`, () => {
    it('a good reply passes through the real SDK and the route answers as the mocked tests expect', async () => {
      gemini.script(...route.good.script)
      const res = await route.call()
      const body = await res.json()
      await route.good.check(res, body)
      expect(res.status).toBe(200)
      if (route.savesOnSuccess !== false) expect(route.saved()).not.toEqual([])
      await vi.waitFor(() => expect(route.logged()).toEqual([expect.objectContaining({ section: route.section, ok: true })]))
    }, timeout)

    for (const kind of Object.keys(HOSTILE_REPLIES) as ReplyKind[]) {
      const skip = route.notApplicable?.[kind] ?? (kind === 'stream-cut-in-tool-call' && route.kind === 'object' ? 'an object call reads one JSON reply, there is no stream to cut' : undefined)
      if (skip) { it.skip(`${kind} — not applicable: ${skip}`, () => {}); continue }
      it(`${kind}: answers JSON, bounded requests, logs ok = false, saves nothing`, () => runHostileRow(route, kind), timeout)
    }

    // #4520. A recitation stop is about the text Gemini wrote, not the prompt, so it keeps its one
    // re-roll. Pinned on the route, where the raw reply has to survive the SDK for the rule to see it.
    it('recitation, then a good reply: asked again once, answers 200, logs ok = true, reports nothing', async () => {
      gemini.script(recitation(), ...route.good.script)
      const res = await route.call()
      const body = await res.json()
      expect(gemini.requests).toHaveLength(2)
      await route.good.check(res, body)
      expect(res.status).toBe(200)
      await vi.waitFor(() => expect(route.logged()).toEqual([expect.objectContaining({ section: route.section, ok: true })]))
      expect(route.reports()).toHaveLength(0)
    }, timeout)

    it('a call Google never answers ends at the deadline: answers JSON, one request, logs ok = false, saves nothing', () => withFastTimers(async () => {
      expect(route.saved()).toEqual([])
      gemini.script(hang())
      const res = await route.call()
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(typeof ((await res.json()) as { error?: unknown }).error).toBe('string')
      // The deadline error is not an `APICallError`, so it is not retried.
      expect(gemini.requests.length).toBe(1)
      await vi.waitFor(() => expect(route.logged().length).toBeGreaterThan(0))
      expect(route.logged().every(l => l.ok === false && l.section === route.section)).toBe(true)
      expect(route.saved()).toEqual([])
      expect(failureReports(route)).toBe(1)
    }), timeout)
  })
}

function runDegradingTable(route: HostileRoute, degrades: NonNullable<HostileRoute['degrades']>): void {
  const timeout = 12_000
  describe(`hostile Gemini replies: ${route.section}${route.label ? ` (${route.label})` : ''}`, () => {
    it('a good reply to the step is used', async () => {
      gemini.script(...(degrades.first ? [degrades.first] : []), ...route.good.script)
      const res = await route.call()
      await route.good.check(res, await res.json())
      expect(res.status).toBe(200)
      await vi.waitFor(() => expect(route.logged().filter(l => l.section === route.section)).toEqual([expect.objectContaining({ ok: true })]))
    }, timeout)

    for (const kind of Object.keys(HOSTILE_REPLIES) as ReplyKind[]) {
      const skip = route.notApplicable?.[kind] ?? (kind === 'stream-cut-in-tool-call' && route.kind === 'object' ? 'an object call reads one JSON reply, there is no stream to cut' : undefined)
      if (skip) { it.skip(`${kind} — not applicable: ${skip}`, () => {}); continue }
      it(`${kind}: the route still answers, the step logs ok = false, bounded requests`, async () => {
        gemini.script(...(degrades.first ? [degrades.first] : []), HOSTILE_REPLIES[kind]())
        const res = await route.call()
        expect(res.status).toBe(200)
        await degrades.check(await res.json())
        expect(gemini.requests.length).toBe((degrades.first ? 1 : 0) + (route.requests?.[kind] ?? expectedRequests(kind, route)))
        await vi.waitFor(() => expect(route.logged().filter(l => l.section === route.section).length).toBeGreaterThan(0))
        expect(route.logged().filter(l => l.section === route.section).every(l => l.ok === false)).toBe(true)
        if (degrades.savedCheck) degrades.savedCheck(); else expect(route.saved()).toEqual([])
        expect(failureReports(route), `reports for ${kind}`).toBe(1)
      }, timeout)
    }

    it('a step Google never answers ends at the deadline: the route still answers, the step logs ok = false, one request for it', () => withFastTimers(async () => {
      gemini.script(...(degrades.first ? [degrades.first] : []), hang())
      const res = await route.call()
      expect(res.status).toBe(200)
      await degrades.check(await res.json())
      expect(gemini.requests.length).toBe((degrades.first ? 1 : 0) + 1)
      await vi.waitFor(() => expect(route.logged().filter(l => l.section === route.section).length).toBeGreaterThan(0))
      expect(route.logged().filter(l => l.section === route.section).every(l => l.ok === false)).toBe(true)
      if (degrades.savedCheck) degrades.savedCheck(); else expect(route.saved()).toEqual([])
      expect(failureReports(route)).toBe(1)
    }), timeout)
  })
}

/**
 * A streamed route (the Coach). The answer is a 200 whose body is a stream of UI message parts, so a
 * failure is an `error` part and not an HTTP status. Per reply kind:
 *   - the body can be read to its end (never a rejection, never a hang);
 *   - a failure the model reported (429, 500, a stream that died) is an `error` part in that body;
 *   - the `ai_call_log` row says `ok = false` for every reply that is not a normal answer: those
 *     three and the replies that carry no answer (empty candidates, a safety stop, a blocked prompt);
 *   - the requests are 1 plus the SDK's own retries on a 429 or a 5xx, and 1 for the rest.
 * Replies that are valid TEXT here (truncated JSON, wrong types, not JSON) are not applicable: the
 * Coach has no schema, and the text is shown as the model wrote it.
 */
function runStreamTable(route: HostileRoute): void {
  const timeout = 15_000
  const errorKinds: ReplyKind[] = ['rate-limited', 'server-error', 'billing-429', 'stream-cut-in-tool-call']
  const textKinds: ReplyKind[] = ['truncated-json', 'wrong-types', 'not-json']
  const readBody = async (res: Response) => Promise.race([
    res.text(),
    new Promise<string>((_, reject) => realSetTimeout(() => reject(new Error('the response body never ended')), 10_000)),
  ])
  describe(`hostile Gemini replies: ${route.section}${route.label ? ` (${route.label})` : ''}`, () => {
    it('a good reply passes through the real SDK and the route streams it', async () => {
      gemini.script(...route.good.script)
      const res = await route.call()
      expect(res.status).toBe(200)
      await route.good.check(res, await readBody(res))
      await vi.waitFor(() => expect(route.logged()).toEqual([expect.objectContaining({ section: route.section, ok: true })]))
    }, timeout)

    for (const kind of Object.keys(HOSTILE_REPLIES) as ReplyKind[]) {
      if (textKinds.includes(kind)) { it.skip(`${kind} — not applicable: the Coach has no schema; the text is shown as the model wrote it`, () => {}); continue }
      const defect = route.knownDefects?.[kind]
      const check = async () => {
        gemini.script(HOSTILE_REPLIES[kind]())
        expect(route.saved()).toEqual([])
        const res = await route.call()
        expect(res.status).toBe(200)
        const body = await readBody(res)
        if (errorKinds.includes(kind)) expect(body).toContain('"type":"error"')
        const wanted = route.requests?.[kind] ?? expectedRequests(kind, route)
        expect(gemini.requests.length).toBe(wanted)
        await vi.waitFor(() => expect(route.logged().length).toBeGreaterThan(0))
        expect(route.logged().every(l => l.ok === false && l.section === route.section)).toBe(true)
        expect(route.saved()).toEqual([])
        // A failure the SDK raised is reported once. A reply with no answer is not an error event (it is
        // a finish reason), and is recorded as `ok = false` in `ai_call_log` only.
        expect(failureReports(route), `reports for ${kind}`).toBe(errorKinds.includes(kind) ? 1 : 0)
      }
      const name = `${kind}${defect ? ` (known defect, ${defect.issue})` : ''}: stream ends, ${errorKinds.includes(kind) ? 'carries an error part, ' : ''}logs ok = false, bounded requests`
      it(name, () => withFastTimers(async () => {
        // A known defect must still fail, and with its own symptom; any other failure is a new break.
        if (defect) await expect(check()).rejects.toThrow(defect.fails)
        else await check()
      }), timeout)
    }
  })
}
