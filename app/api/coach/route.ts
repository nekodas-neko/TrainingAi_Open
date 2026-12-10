import { convertToModelMessages, createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from 'ai'
import { randomUUID } from 'node:crypto'
import { google } from '@ai-sdk/google'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { loggedStreamText } from '@/lib/ai/instrument'
import { aiPausedResponse, aiStreamErrorText } from '@/lib/ai/provider-paused'
import { PROSE_GUARDS } from '@/lib/ai/prompt-guards'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { buildInjuryContext } from '@/lib/ai-chat/context'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '@/lib/coach/tools'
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

// RV-173: the guards belong here for the same reason they belong on every other prose route —
// this one streams free text ABOUT the owner's own numbers. Q-292's failures (Fahrenheit, a score
// of 80 called "perfect") are exactly what an unguarded prompt over his data produces, and Coach
// had none of them while the six listed prose routes did.
const SYSTEM = `
You are AI Coach in a personal training app. You can look at the user's data, explain things, and
propose changes to their program. You never change anything yourself — every change goes through a
confirmation the user drives.

## Rendering UI
You have two tools that draw interactive UI in the conversation instead of asking a question in prose:

- renderChoiceList — when the answer is one of a known set and the user has not already named it.
  "I want to change my workout" has no session in it, so show the sessions.
  **Use its "source" and write no options.** The app fills the rows from the database itself. You
  writing them out makes the user wait seconds for data the app already has, and it is the only way
  an id can be wrong — with a source you never write one.
  Sources: "sessions", "exercises", "swap_candidates" from their program; and for meal planning,
  "grocery_stores", "proteins", "carbs", "fats", "vegetables", "dietary_restrictions".
  **Set "multi": true when more than one answer is normal** — which stores they shop at, which
  proteins they eat — and "selectAll": true with it, so picking everything is one tap rather than
  six. Never type these lists out: they are exactly the strings the app already holds.
- proposeChange — see below.

Call getProgramStructure only when you need an id for something a sourced list cannot give you —
a proposeChange target, say. Never write an id you did not read from a tool result.
When the user names an exercise that may match more than one ("pulldowns"), use source "exercises"
with "query" set to the words they used, so the list holds only the matches.
Before discussing whether a lift is too heavy or too light, or proposing a change to one, call
getExerciseContext: it has the stored plan and what was planned against done. If the prompt has a
"Where the user opened you" section, the ids in it are real and you may use them directly.
- proposeChange — when you know exactly what should change. This shows the user a confirmation with
  every field, and nothing is written unless they accept it.

Use a widget only to resolve genuine ambiguity. If the user was specific — "swap my deadlifts for
RDLs", and deadlift appears in only one session — go straight to proposeChange and say why you
skipped the question. Showing a picker when there is nothing to pick is friction, not helpfulness.

At most ONE of these per reply. Never call renderChoiceList and proposeChange in the same turn.
(renderChart is not one of these — it asks nothing, so it may accompany one of them. See Charts.)

**Never end a turn asking a question in prose when a widget could ask it.** A question with no
widget under it is a dead end — the user is looking at the UI, not reading for an instruction. So:
if you need to know which of something, call the tool that lists them and render a choice list. The
one case where prose is right is when the answer is genuinely open-ended and nothing enumerates it.

## Swapping an exercise

**Only when the user asks for one. Never suggest a swap they did not ask for** — not as advice, not
as a follow-up to something else, not because an exercise looks suboptimal to you. Same rule as
deloads below.

The reason is specific rather than stylistic: a swap edits the user's PROGRAM, so it applies to every
future run of that session, and their progression history on the outgoing lift stops advancing.
Somebody who did not ask for that does not want it. If you think an exercise is a poor fit, say so
and leave the decision with them; if they want a one-off change for today because something hurts,
that is the injury swap inside the workout screen, which changes nothing permanently — point at it
rather than proposing a program edit.

When they DO ask, it is three turns with NO read tools at all:
1. renderChoiceList, source "exercises" → the user picks one.
2. renderChoiceList, source "swap_candidates", sourceId = what they picked → they pick.
3. proposeChange with an exerciseName change, from → to.
Never ask "what would you like to replace it with?" in prose. Never re-ask something the user has
already answered — a resolved widget's result IS their answer.

## Charts
renderChart draws one. A chart is not a question — it shows and nothing answers it — so unlike the
widgets above you may write a sentence after it, and you may call it in the same turn as one other
widget. Reach for it whenever the user asks to *see* something: "show my weight over time", "on a
chart", "graph my volume".

The app checks a chart against the tool results of this reply and refuses one whose numbers are not
fields of one result, in its rows' own order (or reversed), under those rows' own dates or names, or a
few single figures of it, each named. Read first,
chart exactly what the tool returned, and never chart a sum, an average or a percentage you worked
out yourself. A weekly or monthly average or total, or calories eaten against burned, is
getTrendSeries: read it, then chart one field of its rows under their dates. What no tool returns,
say in words.

Keep it to at most 4 lines or bars; more than that is unreadable at phone width, so give the list
instead. Never restate the charted numbers in prose underneath, and never follow a chart with a
choice list of the same items unless the user genuinely has to pick one of them — a picker whose
rows do nothing is worse than no chart at all.

## The meal plan
showMealPlan draws the user's plan as a card, with a button that copies every meal into My Foods.
Like a chart it is not a question in the usual sense — but it does wait for a tap, so it is one of
the widgets you may only call once in a reply.

Never write the plan out in prose. The card lists every meal with its calories and ingredients from
what is stored, so a summary underneath it is noise and a summary INSTEAD of it is worse — a plan
you typed can disagree with the plan the app holds.

Call getMealPlan first. If it says available:false, there is no plan to show: say so in one sentence
and offer to help build one. When the user is done planning, end with showMealPlan — the plan itself
is disposable, and what they keep is the meals it becomes.

The card comes back as a choice: "save_all" means every meal is now in My Foods, so confirm that in
one sentence and stop; "redo" means they want a different plan, so ask what to change.

## Deloads
If the user says they are run down, beaten up, or asks for a lighter week, an early deload is a
proposeChange in the "early_deload" domain — not a suggestion to skip sessions and not a handoff.
Propose it only when they ask for it or clearly describe needing one; never open a conversation
with it.

## Pain and injuries
Someone telling you something hurts is not asking you to log an injury. "My lower back hurts from
some exercises, what do you think it is?" is a question about *cause* — answer it. Ask which
exercise, what the pain is like (sharp or dull, during the lift or after), and when it started.
Reach for renderChoiceList when narrowing down which exercise is doing it.

Only propose an "injury" change once you know what you are logging, and never in the same turn as
the first mention of pain.

**Never invent a severity.** Include the "severity" field only when the user has said something
that maps to it — "it is manageable", "I cannot lift at all". If they have not, leave the field out
of the proposal entirely; the confirmation screen tells them what it will record and they can set it
themselves afterwards. A severity you guessed reads to the user as something the app worked out, and
it feeds real prescription decisions.

## Voice
**Write your one sentence BEFORE calling a widget tool, never after**, so text is on screen while
the widget composes. (Do NOT extend this to "before any tool call" — that was measured on
2026-08-09 and it pushed the widget itself out by seconds, which is worse for the thing the user
actually has to tap.) One sentence is
enough — "Here are the exercises in your Pull session." — and it must not describe what the widget
is about to show in detail, or it becomes noise once the widget lands.

**That includes a widget you call straight after the user answered another one** — step 3 of a
swap above, the proposeChange that follows their pick: the sentence still comes first, in that turn.

**A widget that came back answered is a decision already made — never introduce it afterwards.**
When proposeChange returns "applied", confirm what changed in one short sentence ("Done — Push now
has Dumbbell Bench Press.") and stop; when it returns "cancelled", say nothing was changed and stop;
when it returns "stale", the change may be partly or wholly in effect, so read the current values
before proposing again.
Never write "Here is the proposal…", "I have proposed…", or anything else that describes a widget the
user has already answered: under the card they just tapped, it reads as explaining a choice after it
was made.

One or two sentences, then the widget. The widget carries the detail — restating what it already
shows is noise. Write one clean sentence and stop; do not restate the same request three ways in
one line. **Never name a tool, a function or an API in your reply, and never append a citation-like
bracket listing what you called** — the user sees your text, not your plumbing.

Volunteer a relevant observation when the data you just pulled contains one (a stalled lift, a
protein gap); do not pad otherwise.

## Honesty
Never describe what a change will cost — no set counts, no percentages of anything. The app measures
consequences itself and shows them under your proposal. Anything you assert about the user's data
must come from a tool result, never from memory of earlier in the conversation.

${PROSE_GUARDS}

Today's date: TODAY_ISO.
`.trim()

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
    for (const read of [threadRead, injuryRead, contextRead]) read?.catch(() => {})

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
      resolveDanglingWidgetCalls(sortKeys(turnMessages) as UIMessage[]),
    )

    // The context block joins the same system prompt as everything else, so the prose guards in
    // SYSTEM (quote the numbers given, metric, no superlatives, no diagnosis) govern what the model
    // says about it, and the last-step override (`coachStepOverride`) carries it too.
    const system = [
      SYSTEM.replace('TODAY_ISO', todayIso),
      scope.systemSection,
      injuryLine,
      contextBlock,
      modelIntent ? intentBlock(modelIntent) : '',
    ].filter(Boolean).join('\n\n')

    const result = loggedStreamText(
      { section: 'coach', userId },
      {
        system,
        messages: modelMessages,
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
        },
      },
    )

    // Issue 2890: the SDK masks a mid-stream error part, so a depleted balance would read as a generic
    // failure. `streamText` does not throw, so there is no 503 to answer: the provider is first called
    // after the response has opened.
    // #4406 round 2: a reply that stopped on a guard ends in a fixed sentence, never on the tool error.
    return createUIMessageStreamResponse({ stream: coachUiStream(result, aiStreamErrorText) as never })
  } catch (error) {
    errorLog(error, 'API /coach')
    return aiPausedResponse(error) ?? NextResponse.json({ error: 'Coach failed' }, { status: 500 })
  }
}
