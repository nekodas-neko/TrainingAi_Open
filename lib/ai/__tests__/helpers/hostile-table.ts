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
//     failure is a 429 or a 5xx, or (generateObject) a reply the schema refused;
//   - a billing 429 is never retried;
//   - anything else (a reply the SDK cannot read at all) is not retried.
import { expect, it, describe, vi } from 'vitest'
import { AI_SECTIONS, type AiSection } from '@/lib/ai/instrument'
import { gemini, emptyCandidates, safetyStop, promptBlocked, truncatedJson, wrongTypes, notJson, rateLimited, billing429, serverError, streamCutInToolCall, type GeminiReply } from './fake-gemini'

export type ReplyKind =
  | 'empty-candidates' | 'safety-stop' | 'prompt-blocked' | 'truncated-json' | 'wrong-types' | 'not-json'
  | 'rate-limited' | 'server-error' | 'billing-429' | 'stream-cut-in-tool-call'

export const HOSTILE_REPLIES: Record<ReplyKind, () => GeminiReply> = {
  'empty-candidates': emptyCandidates,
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
  /** What the route saved (rows written, plans stored, ...). Compared before and after a hostile reply. */
  saved: () => unknown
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
  /** Per-kind override of the request count, with the reason stated beside it in the route's file. */
  requests?: Partial<Record<ReplyKind, number>>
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
    case 'empty-candidates': case 'prompt-blocked': return 1
    default: return 2 // 429 / 5xx retried once; a refused reply is re-rolled once
  }
}

export function runHostileTable(route: HostileRoute): void {
  if (route.degrades) return runDegradingTable(route, route.degrades)
  const timeout = 12_000
  describe(`hostile Gemini replies: ${route.section}${route.label ? ` (${route.label})` : ''}`, () => {
    it('a good reply passes through the real SDK and the route answers as the mocked tests expect', async () => {
      gemini.script(...route.good.script)
      const before = route.saved()
      const res = await route.call()
      const body = await res.json()
      await route.good.check(res, body)
      expect(res.status).toBe(200)
      if (route.savesOnSuccess !== false) expect(route.saved()).not.toEqual(before)
      await vi.waitFor(() => expect(route.logged()).toEqual([expect.objectContaining({ section: route.section, ok: true })]))
    }, timeout)

    for (const kind of Object.keys(HOSTILE_REPLIES) as ReplyKind[]) {
      const skip = route.notApplicable?.[kind] ?? (kind === 'stream-cut-in-tool-call' && route.kind === 'object' ? 'an object call reads one JSON reply, there is no stream to cut' : undefined)
      if (skip) { it.skip(`${kind} — not applicable: ${skip}`, () => {}); continue }
      it(`${kind}: answers JSON, bounded requests, logs ok = false, saves nothing`, async () => {
        gemini.script(HOSTILE_REPLIES[kind]())
        const before = route.saved()
        const res = await route.call()
        expect(res.status).toBeGreaterThanOrEqual(400)
        if (route.failureStatus) expect(route.failureStatus(kind)).toContain(res.status)
        const body = await res.json() as { error?: unknown }
        expect(typeof body.error).toBe('string')
        expect(gemini.requests.length).toBe(route.requests?.[kind] ?? expectedRequests(kind, route))
        await vi.waitFor(() => expect(route.logged().length).toBeGreaterThan(0))
        expect(route.logged().every(l => l.ok === false && l.section === route.section)).toBe(true)
        expect(route.saved()).toEqual(before)
      }, timeout)
    }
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
        if (degrades.savedCheck) degrades.savedCheck(); else expect(route.saved()).toEqual(0)
      }, timeout)
    }
  })
}
