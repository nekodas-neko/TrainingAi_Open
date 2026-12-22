import { convertToModelMessages, createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from 'ai'
import { randomUUID } from 'node:crypto'
import { google } from '@ai-sdk/google'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { loggedStreamText } from '@/lib/ai/instrument'
import { streamReadFailureLogger } from '@/lib/ai/stream-read-failure'
import { reportAiFailure } from '@/lib/ai/retry'
import { aiPausedResponse, aiStreamErrorText } from '@/lib/ai/provider-paused'
import { isAiDailyLimit, releaseAiCall, reserveAiCall, type AiCallReservation } from '@/lib/ai/daily-limit'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { buildInjuryContext } from '@/lib/ai-chat/context'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '@/lib/coach/tools'
import { buildCoachSystemPrompt } from '@/lib/coach/system-prompt'
import { coachScope, pickTools, withClientDomains } from '@/lib/coach/scopes'
import { coachStepOverride, coachStopWhen, guardWritingStep, coachUiStream } from '@/lib/coach/step-limit'
import { refusedChartsThisTurn } from '@/lib/coach/chart-check'
import { resolveDanglingWidgetCalls } from '@/lib/coach/dangling-widgets'
import { errorLog } from '@trainingai/shared/logger'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { CoachContextSchema } from '@trainingai/shared/coach/context'
import { getDb, ensureSchema } from '@/lib/data/postgres/client'
import { resolveCoachContext } from '@/lib/coach/context'
import { CoachIntentSchema, intentAllowed } from '@trainingai/shared/coach/chips'
import { CoachDeltaSchema, COACH_TURN_MAX_MESSAGES, THREAD_MISMATCH } from '@trainingai/shared/coach/delta'
import { resolveTurnMessages } from '@/lib/coach/turn-messages'
import { stubEarlierReads } from '@/lib/coach/stub-earlier-reads'
import { sortKeys } from '@/lib/coach/threads'
import { intentBlock, intentReadsPreference } from '@/lib/coach/intents'
import { whyThisWeightFor } from '@/lib/coach/about'

/**
 * Sized from production, not guessed. The schema caps a conversation at 60 messages but each is
 * `z.unknown()`, so it bounds the count and nothing else. Measured against the real
 * `coach_messages` table: **max 52,571 bytes, mean 9,463** over the 20 messages that exist. Sixty of
 * the observed maximum is 3.1 MB, so 8 MB is ~2.5x a already-pessimistic construction while still
 * refusing the 20 MB body this sweep exists to stop.
 *
 * Stated honestly: 52 KB is the **owner's** observed maximum — `claude_ro` is row-scoped to one
 * user — so it is a floor on the true maximum, which is why the headroom is generous rather than
 * tight. Do not lower it without re-measuring; a rejected body here loses a live conversation.
 */
const MAX_BODY_BYTES = 8 * 1024 * 1024

const NO_STORE = { 'Cache-Control': 'private, no-store' }

const BodySchema = z.object({
  messages: z.array(z.unknown()).min(1).max(60).optional(),
  /**
   * #4408: the same conversation as a delta against the saved thread (what the server does not hold
   * yet). Exactly one of `messages` and `turn` is sent: a server that does not know `turn` rejects the
   * body for lack of `messages`, and the phone sends the full history instead.
   */
  turn: CoachDeltaSchema.optional(),
  /**
   * Which named scope this conversation runs in (LA-47) — the Nutrition tab opens Coach in
   * `nutrition`, everything else in `general`.
   *
   * A loose `string` rather than an enum on purpose: `coachScope` widens an unknown id to
   * `general`, and a client on a build that names a scope this one has not shipped should get a
   * working Coach rather than a 400. The scopes are a routing convenience, not a security
   * boundary — every tool a narrow scope withholds is one the general scope offers anyway.
   */
  scope: z.string().max(40).optional(),
  /**
   * #3896 step 2: the screen the Coach was opened from, as ids only. Every id is ownership-checked
   * before anything reads by it, and the block the model sees is written from the user's own rows
   * (`lib/coach/context.ts`) — no client text reaches the prompt. Optional, so a build that does
   * not send it gets the Coach it had.
   */
  context: CoachContextSchema.optional(),
  /**
   * #3896 step 5: the gated patch domains this client renders (`GATED_PATCH_DOMAINS`). A gated domain
   * is offered only to a client that names it, so an older Preview build or the web app never gets a
   * proposal its own copy of the patch schema would reject. Loose strings, so a newer client naming a
   * domain this server has not shipped still gets a working Coach; only known gated names count.
   */
  patchDomains: z.array(z.string().max(40)).max(20).optional(),
  /**
   * #3896 steps 6 and 7: the Coach button this message came from. An enum only: the instruction it
   * stands for is the server's (`lib/coach/intents.ts`), and it is refused (400, no model call) unless
   * it fits the checked context and what the client renders (`intentAllowed`).
   */
  intent: CoachIntentSchema.optional(),
}).refine(body => (body.messages === undefined) !== (body.turn === undefined), {
  message: 'send exactly one of messages and turn',
})


/** A reply the app writes itself, streamed in the same UI message protocol as a model reply so the
 *  client shows it in the conversation like any other assistant message. */
function codeReply(text: string) {
  const id = randomUUID()
  return createUIMessageStreamResponse({
    headers: { 'Cache-Control': 'private, no-store' },
    stream: createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: 'start' })
        writer.write({ type: 'text-start', id })
        writer.write({ type: 'text-delta', id, delta: text })
        writer.write({ type: 'text-end', id })
        writer.write({ type: 'finish' })
      },
    }),
  })
}

/**
 * AI Coach's chat route.
 *
 * Separate from `/api/ai-chat` on purpose. That route streams **plain text** and its client
 * hand-rolls a `getReader()` loop, which cannot understand tool-call parts; this one streams the
 * UI message protocol so widgets reach the client. Both exist until Phase 2 repoints the four
 * live entry points, at which point the old pair is deleted.
 *
 * `app/coach/coach-content.tsx` drives this route (it is the chat transport's `api`), so its
 * output reaches the owner. It said "no user-facing entry point yet" until RV-173, which is part
 * of why it was never added to the prose-guard list.
 */
export async function POST(req: Request) {
  // #4631: the first model request's place in the daily count. Given back if the route answers
  // without handing it to the model call.
  let held: Promise<AiCallReservation> | null = null
  try {
    const session = await auth()
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    if (!rateLimit(`${userId}:coach`, 15, 60_000)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    }

    const read = await readJsonLimited(req, MAX_BODY_BYTES)
    if (!read.ok) {
      return read.reason === 'too_large'
        ? NextResponse.json({ error: 'Request too large' }, { status: 413, headers: NO_STORE })
        : NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })
    }
    const parsed = BodySchema.safeParse(read.body)
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })

    const scope = withClientDomains(coachScope(parsed.data.scope), parsed.data.patchDomains)
    const tz = session.user?.timezone ?? DEFAULT_TZ
    const todayIso = todayInTz(tz)
    const repo = await getRepositoryAsync()

    // #4450: the turn's first reads start together (the thread, the injuries, the context): none
    // depends on another. Only these three, because the pool is 10 and a wide fan is slower. Each
    // answer is read below in the order the sequential code read it, so the first refusal is the
    // same one; a read that fails after the route has already answered is not left unhandled.
    // An intent this scope does not offer is refused before the context is read (that read is not even
    // started for it), as it always was.
    const intent = parsed.data.intent
    const intentRefused = !!intent && !intentAllowed(intent, {
      lift: parsed.data.context?.origin === 'exercise' && !!parsed.data.context.sessionExerciseId,
      liftPreference: scope.patchDomains.includes('lift_preference'),
      training: scope.readTools === null,
    })
    const turn = parsed.data.turn
    const threadRead = turn
      ? (async () => { await ensureSchema(); return resolveTurnMessages(getDb(), userId, turn) })()
      : null
    const injuryRead = (async () => repo.listInjuries(userId))()
    const contextInput = parsed.data.context
    // The lift's stored preference is the `from` of a lift-card change. Only a lift button's turn
    // is told to read it from the block, so only that turn pays for the read; every other turn's
    // prompt is as it was.
    const readsPreference = scope.patchDomains.includes('lift_preference') && intentReadsPreference(intent)
    const startContext = () => contextInput && !intentRefused
      ? (async () => {
          await ensureSchema()
          return resolveCoachContext(
            getDb(), repo, userId, contextInput, tz,
            // The nutrition scope withholds training reads, so it gets no training block either.
            { training: scope.readTools === null, ...(readsPreference && { preference: true }) },
          )
        })()
      : null
    // Reading the preference also clears the person's expired one-shots, which is a write. A request
    // the route goes on to refuse must have written nothing, so that one context read waits until
    // the thread has been accepted; every other context read starts now.
    let contextRead = readsPreference ? null : startContext()
    // #4631: counting is two database trips, so it runs beside these reads and not after them. Its
    // refusal is read just before the model call.
    held = reserveAiCall(userId)
    for (const read of [threadRead, injuryRead, contextRead, held]) read?.catch(() => {})

    // #4408: a turn that carries a delta is laid over the saved thread first, verifying the thread is
    // this user's, so every line below reads the whole conversation as it always has.
    let turnMessages = parsed.data.messages as unknown[] | undefined
    if (threadRead) {
      const resolved = await threadRead
      if (!resolved.ok) {
        return resolved.reason === 'too_long'
          ? NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })
          : NextResponse.json({ error: THREAD_MISMATCH }, { status: 409, headers: NO_STORE })
      }
      turnMessages = resolved.messages
    }
    if (!turnMessages?.length || turnMessages.length > COACH_TURN_MAX_MESSAGES) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })
    }

    // A widget the user typed past instead of tapping has no result, and the provider refuses a
    // thread containing an unanswered tool call — which wedged the conversation permanently rather
    // than for one turn. Close those off first (see `dangling-widgets.ts`).
    // Issue 2213. Always-on, not a tool: an injury has to constrain an answer the model did not
    // realise was about injury. Fails to "no line" — a read failure must not take chat down, and
    // the workout engine applies the injury regardless.
    let injuryLine = ''
    try {
      injuryLine = buildInjuryContext(await injuryRead, todayIso)
    } catch (error) {
      errorLog(error, 'API /coach injury context')
    }

    // Before the model is called, and refusing rather than dropping: a context id that is not the
    // user's answers the same 404 the apply path gives a foreign target, and nothing is streamed.
    if (intentRefused) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })
    }

    if (readsPreference) contextRead = startContext()
    let contextBlock = ''
    if (contextRead) {
      const resolved = await contextRead
      if (!resolved.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      contextBlock = resolved.block
    }

    // #3896 review, the Orchestrator's call: "Why this weight?" is answered by code, with no model
    // call, so every number in the answer is one the app worked out (no model-reported number is shown
    // as fact). The intent gate above has already required a lift context, and the context was just
    // checked as the user's; `whyThisWeightFor` checks the slot again before it reads by it.
    // Only the button's own turn is answered this way. The app keeps sending the intent until the
    // person types or taps another button, so a tool-result request that follows (an earlier choice
    // list reopened and answered) can still carry it: that request is a continuation for the model,
    // and answering it with the "why" text again would swallow the person's pick. There the stale
    // intent is dropped instead.
    const buttonTurn = (turnMessages.at(-1) as { role?: unknown } | undefined)?.role === 'user'
    if (intent === 'lift_why_weight' && buttonTurn && parsed.data.context?.sessionExerciseId) {
      const text = await whyThisWeightFor(getDb(), repo, userId, parsed.data.context.sessionExerciseId, tz, todayIso)
      if (text === null) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return codeReply(text)
    }
    const modelIntent = intent === 'lift_why_weight' ? undefined : intent

    // One key order for every message the model sees: a message sent in full has the phone's key order
    // and the same message read back from the saved thread has jsonb's, and a reorder anywhere in the
    // prefix defeats the provider's cache for everything after it (#4408 review).
    const modelMessages = await convertToModelMessages(
      stubEarlierReads(resolveDanglingWidgetCalls(sortKeys(turnMessages) as UIMessage[])),
    )

    // The context block joins the same system prompt as everything else, so the prose guards in
    // SYSTEM (quote the numbers given, metric, no superlatives, no diagnosis) govern what the model
    // says about it, and the last-step override (`coachStepOverride`) carries it too.
    const system = [
      buildCoachSystemPrompt(scope).replace('TODAY_ISO', todayIso),
      scope.systemSection,
      injuryLine,
      contextBlock,
      modelIntent ? intentBlock(modelIntent) : '',
    ].filter(Boolean).join('\n\n')

    // #4820: the person leaving, as one signal the route owns. Node's Request follows the client's abort
    // through a weak reference, so a collection mid-reply could drop `req.signal` and a leave would not
    // reach the model. The response stream's own cancel() (Next.js calls it when the connection closes)
    // does not depend on the Request's lifetime, so it aborts this too; `req.signal` still does.
    const left = new AbortController()
    if (req.signal.aborted) left.abort()
    else req.signal.addEventListener('abort', () => left.abort(), { once: true })

    // #4631. A turn started at the daily limit is refused before the reply opens, so it reaches the
    // client as the same 503 notice every other AI route gives. The caught error answers it below.
    const reserved = await held

    const logReadFailure = streamReadFailureLogger({ section: 'coach', userId })
    const result = loggedStreamText(
      { section: 'coach', userId, reserved },
      {
        system,
        messages: modelMessages,
        // #4466: the person left (the phone aborts the request when the Coach screen closes), so the
        // model call stops with it instead of generating, and being billed for, a reply nobody reads.
        // The SDK does not retry an aborted call. The Coach has no deadline of its own to combine with.
        abortSignal: left.signal,
        tools: guardWritingStep({
          // Scoped by WITHHOLDING, never by instructing (LA-47): a prompt saying "do not read
          // workout data" is a request a model will occasionally ignore; a tool it never receives
          // is a boundary it cannot cross. The general scope withholds nothing, so this is a no-op
          // for every caller that does not name one.
          ...pickTools(buildChatTools(repo, userId, tz, todayIso, scope.trendMetrics), scope.readTools),
          ...buildWidgetTools(repo, userId, scope, tz),
          // Grounding for research answers. `useSearchGrounding` was removed in @ai-sdk/google v3 —
          // it is a provider tool now. Measured 2026-08-08 that Gemini accepts it **alongside**
          // function declarations and still returns sources (3 and 7 on two probe prompts), which
          // was the open risk: historically the two could not be combined.
          google_search: google.tools.googleSearch({}),
        }),
        // **The thinking level is what made Coach fast** (Q-170) — set to 'minimal' on the `coach` entry
        // of `AI_SECTIONS` (lib/ai/instrument.ts), no longer here. Latency here is almost entirely output-token
        // generation — measured at ~1.8 s fixed overhead plus ~270 tokens/sec — and a picker turn
        // was emitting **2,204 output tokens to render a ~400-token widget**. The rest was
        // reasoning the user never sees. Dropping the thinking level took the same turn to 554
        // tokens and **10.0 s → 3.5 s**, with no observed quality loss across the hardest flows
        // (three-turn swap, create-an-exercise-with-muscles, a six-tool progression analysis).
        //
        // Two other levers were measured first and BOTH made it worse — inlining the program into
        // the system prompt, and forcing a sentence before every tool call. See the Q-170 backlog
        // entry before trying either again.
        // The read-only tools may chain; a widget tool ends the turn by suspending, so this bounds
        // data gathering rather than widget rendering.
        stopWhen: coachStopWhen,
        // #2792: the last step answers. A question that chains read tools used to spend all six steps
        // reading and end with no answer at all — "Which of my sessions has the most volume?" and a
        // bench-vs-squat comparison did so in 5 of 6 runs on 2026-10-11. On the final step only the
        // chart stays available and the model is told to answer from what it has read.
        prepareStep: ({ stepNumber, messages }) => coachStepOverride(stepNumber, system, refusedChartsThisTurn(messages)),
        // A mid-stream failure is delivered to the client as an error *part*, not an HTTP error,
        // and the SDK masks its text. Without this the server records nothing and the only symptom
        // is a chat that stops — log it here so a failure is diagnosable.
        onError({ error }) {
          errorLog(error, 'API /coach stream')
          // #4500. Also in `error_events`, with the person: a stream the SDK retried and gave up on left
          // only a console line. `retry.ts` is not in a stream, so nothing else reports it.
          reportAiFailure(error, { userId, url: '/api/coach' })
        },
      },
    )

    held = null

    // Issue 2890: the SDK masks a mid-stream error part, so a depleted balance would read as a generic
    // failure. `streamText` does not throw, so there is no 503 to answer: the provider is first called
    // after the response has opened.
    // #4406 round 2: a reply that stopped on a guard ends in a fixed sentence, never on the tool error.
    // #4509: a connection that dies in the middle of the reply ends the stream with an error part, is
    // logged and reported once; the person leaving (the request's own signal) is not that.
    const replyStream = coachUiStream(result, aiStreamErrorText, {
        signal: left.signal,
        onFailure: error => {
          errorLog(error, 'API /coach stream read')
          logReadFailure(error)
          reportAiFailure(error, { userId, url: '/api/coach' })
          return aiStreamErrorText(error)
        },
      })
    const replyReader = replyStream.getReader()
    const reply = new ReadableStream({
      async pull(controller) {
        const { done, value } = await replyReader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      },
      cancel(reason) {
        left.abort(reason)
        return replyReader.cancel(reason)
      },
    })
    return createUIMessageStreamResponse({ stream: reply as never })
  } catch (error) {
    if (!isAiDailyLimit(error)) errorLog(error, 'API /coach')
    return aiPausedResponse(error) ?? NextResponse.json({ error: 'Coach failed' }, { status: 500 })
  } finally {
    void held?.then(releaseAiCall, () => {})
  }
}
