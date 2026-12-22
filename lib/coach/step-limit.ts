// #2792 — how many steps one Coach reply may take, and what the last one may do.
//
// A question that chains read tools used to spend all six steps reading and end with no answer at
// all (measured on pnpm dev, 2026-10-11: "Which of my sessions has the most volume?" ended on a read
// tool in 3 of 3 runs). The last step now answers: only the chart stays available — a chart is an
// answer, and the server answers it in the same request, then the extra writing step follows — and the system
// prompt is told to answer from what it has read. After: 8 of 8 runs ended in a chart or prose.
//
// #4406: a chart is checked on the server and answered in the same request, so nothing waits for the
// phone's "shown" any more. The loop gets one more step that only writes, and a model that keeps
// charting numbers the check refuses is cut off after two refusals.
//
// #4451: the sentence comes first and the chart ends the reply, so a chart drawn with its sentence
// stops the loop instead of paying for another model call (see {@link chartEndsReply}).

import { isPersonLeaving } from '@/lib/ai/person-left'

/** Steps one reply may take. The read-only tools chain; a widget ends the turn by suspending. */
export const COACH_MAX_STEPS = 6

/** Steps the loop may run: the six above plus one that only writes. A chart is checked on the server
 *  now (#4406), so a chart on the last step is answered in the same request and the model needs a step
 *  after it to speak; and a chart the check refused on that step needs one to answer in words. */
export const COACH_LOOP_STEPS = COACH_MAX_STEPS + 1

/** Appended on the writing-only step: no tool is left, so the reply is words. */
export const WORDS_ONLY_NOTE = 'Write your answer now, in words, from the tool results above. Call no tool.'

/** Appended to the system prompt on the last step. Withholding every tool with `toolChoice: 'none'`
 *  was tried first and was not enough on its own: Gemini still emitted a call (usually a chart), which
 *  then failed as an unknown tool. */
export const FINAL_STEP_NOTE = 'You have used all your data lookups for this reply. Answer the user now from the tool results above: in prose, or, if a chart answers it, with one sentence followed by one renderChart. Call no other tool.'

/** The `prepareStep` override for step `stepNumber` (0-based): none before the last step, except that the
 *  step number always goes to the tools. `refusedCharts` is how many charts this reply has had refused. */
export function coachStepOverride(
  stepNumber: number,
  system: string,
  refusedCharts = 0,
): { activeTools?: string[]; toolChoice?: 'none'; system?: string; experimental_context: CoachStepContext } {
  const experimental_context = { step: stepNumber }
  if (stepNumber >= COACH_MAX_STEPS) {
    return { activeTools: [], toolChoice: 'none', system: `${system}\n\n${WORDS_ONLY_NOTE}`, experimental_context }
  }
  if (refusedCharts >= COACH_MAX_REFUSED_CHARTS) {
    // Two charts were refused: no third. The model answers in words from what it has read.
    return { activeTools: [], toolChoice: 'none', system: `${system}\n\n${CHART_REFUSED_NOTE}`, experimental_context }
  }
  return stepNumber === COACH_MAX_STEPS - 1
    ? { activeTools: ['renderChart'], system: `${system}\n\n${FINAL_STEP_NOTE}`, experimental_context }
    : { experimental_context }
}

export const CHART_REFUSED_NOTE = 'Two charts were refused because they did not match the tool results of this reply. Draw no more charts and call no tool: answer in words from the tool results above.'

/** Refused charts one reply may have; after this many `renderChart` is withheld and the model writes. */
export const COACH_MAX_REFUSED_CHARTS = 2

/** Starts of the errors the guards throw. `coachStopWhen` ends the loop on them. */
export const CHART_LIMIT_ERROR = 'No more charts in this reply.'
export const WRITING_STEP_ERROR = 'This is the writing step: no tool runs now.'

/** The step the loop is on, handed to every tool's `execute` as `experimental_context` by `prepareStep`. */
export type CoachStepContext = { step: number }

/** True when `execute` runs on a step that may only write. */
export function isWritingOnlyStep(context: unknown): boolean {
  const step = (context as Partial<CoachStepContext> | null | undefined)?.step
  return typeof step === 'number' && step >= COACH_MAX_STEPS
}

type Exec = (input: unknown, options: { experimental_context?: unknown }) => unknown

/** Every tool refuses without running on the writing-only step. The SDK resolves a call the model makes
 *  anyway against the full tool set, so withholding the tools from the model is not enough. */
export function guardWritingStep<T extends Record<string, unknown>>(tools: T): T {
  const out: Record<string, unknown> = {}
  for (const [name, t] of Object.entries(tools)) {
    const original = (t as { execute?: Exec }).execute
    out[name] = typeof original === 'function'
      ? {
          ...(t as object),
          execute: (input: unknown, options: { experimental_context?: unknown }) => {
            if (isWritingOnlyStep(options?.experimental_context)) throw new Error(WRITING_STEP_ERROR)
            return original.call(t, input, options)
          },
        }
      : t
  }
  return out as T
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GUARD_ERROR_RE = new RegExp(`^(${[CHART_LIMIT_ERROR, WRITING_STEP_ERROR].map(escapeRe).join('|')})`)

/** True for the error one of the two guards throws. Built from the constants, so rewording a message
 *  cannot quietly turn the stop off. */
export function isGuardError(error: unknown): boolean {
  return GUARD_ERROR_RE.test(String((error as Error | undefined)?.message ?? error))
}

type StepContent = { type: string; error?: unknown; text?: string; toolName?: string; providerExecuted?: boolean }
type Step = { content?: StepContent[] }

const contentOf = (step: Step | undefined) => step?.content ?? []
const toolCalls = (step: Step | undefined) => contentOf(step).filter(c => c.type === 'tool-call' && !c.providerExecuted)

/**
 * #4451: true when the last step drew its chart and the reply already has its sentence, so nothing is
 * left to write. It is false, and the model gets another step, when:
 *  - the step called anything besides charts (a read it still has to answer from);
 *  - a chart was refused (its extra try);
 *  - no sentence was written with the chart. A chart alone reads as unfinished, so the model writes it
 *    under the chart, as every chart reply did before.
 * The sentence may sit in the chart's own step or in a step just before it that only tried a chart and
 * had it refused, which is already on screen when the second try lands. Text in a step that also read
 * data was written before the data was in, so it does not count.
 */
export function chartEndsReply(steps: Step[]): boolean {
  const last = steps[steps.length - 1]
  const calls = toolCalls(last)
  if (calls.length === 0 || calls.some(c => c.toolName !== 'renderChart')) return false
  if (contentOf(last).some(c => c.type === 'tool-error')) return false
  const onlyCharts = (step: Step) => toolCalls(step).length > 0 && toolCalls(step).every(c => c.toolName === 'renderChart')
  for (let i = steps.length - 1; i >= 0 && onlyCharts(steps[i]); i--) {
    if (contentOf(steps[i]).some(c => c.type === 'text' && c.text?.trim())) return true
  }
  return false
}

/** Stops the loop at its step limit, once a chart has ended the reply, or as soon as a step ran into a
 *  guard: the model called a tool it was told it could not, and another model call would only repeat it. */
export function coachStopWhen({ steps }: { steps: Step[] }): boolean {
  if (steps.length >= COACH_LOOP_STEPS) return true
  if (contentOf(steps[steps.length - 1]).some(c => c.type === 'tool-error' && isGuardError(c.error))) return true
  return chartEndsReply(steps)
}

/** The reply's last words when the loop stopped on a guard (#4406 round 2). The stream would otherwise
 *  end on the step with the tool error, and an app that has not been updated yet counts that as a
 *  finished tool call and sends the conversation again, with new call ids each time. A step with only
 *  text has nothing to send for, on any version of the phone. No model call writes this. */
export const GUARD_REPLY_TEXT = 'I could not draw that chart from your data. Ask me again and I will answer in words.'

type UiChunk = { type: string; [k: string]: unknown }

/** Wraps the UI message stream: if a guard error went by (`sawGuard()`), a fixed text-only step is
 *  written just before the stream's `finish`, so the reply never ends on a server-answered tool step. */
export function withGuardReply(stream: ReadableStream<UiChunk>, sawGuard: () => boolean): ReadableStream<UiChunk> {
  return stream.pipeThrough(new TransformStream<UiChunk, UiChunk>({
    transform(chunk, controller) {
      if (chunk.type === 'finish' && sawGuard()) {
        const id = `guard-reply-${Math.random().toString(36).slice(2)}`
        controller.enqueue({ type: 'start-step' })
        controller.enqueue({ type: 'text-start', id })
        controller.enqueue({ type: 'text-delta', id, delta: GUARD_REPLY_TEXT })
        controller.enqueue({ type: 'text-end', id })
        controller.enqueue({ type: 'finish-step' })
      }
      controller.enqueue(chunk)
    },
  }))
}

/** #4509. Passes the stream through; if reading it fails (the connection to the model died part-way
 *  through a reply) the failure is handed to `onFailure`, which returns the text of an `error` part, the
 *  part a 429 or a 500 ends the stream with, and the stream then ends cleanly. The phone shows its
 *  failure state for that part; without this the response body itself rejected and nothing was logged.
 *  When the request's own signal has fired the person left, and the failure goes on exactly as before. */
export function withReadFailure(
  stream: ReadableStream<UiChunk>,
  opts: { signal?: AbortSignal; onFailure: (e: unknown) => string },
): ReadableStream<UiChunk> {
  const reader = stream.getReader()
  let cancelled = false
  return new ReadableStream<UiChunk>({
    async pull(controller) {
      let step: ReadableStreamReadResult<UiChunk>
      try {
        step = await reader.read()
      } catch (err) {
        // The reader being cancelled (the person left, Next.js cancels the body) is not a dead connection.
        if (cancelled) return
        // Only the abort itself is the person leaving. A connection that dies as they leave is still a
        // failure (the same rule as `isPersonLeaving` everywhere else), or it would leave no row at all.
        if (isPersonLeaving(err, opts.signal)) { controller.error(err); return }
        controller.enqueue({ type: 'error', errorText: opts.onFailure(err) })
        controller.close()
        return
      }
      if (cancelled) return
      if (step.done) controller.close()
      else controller.enqueue(step.value)
    },
    cancel(reason) { cancelled = true; return reader.cancel(reason) },
  })
}

/**
 * #4451. A reply that ends with the chart ends on a step the server has already answered, and an app
 * that resends on `lastAssistantMessageIsCompleteWithToolCalls` (the web app, a phone build from before
 * #4406's review) would take that for a tool call still waiting on the model and send the conversation
 * again. So such a stream is closed with an empty step: no tool in it, nothing to draw, nothing sent to
 * the model later. A card waiting for the person has no result, and is left as the last step.
 */
export function withClosedLastStep(stream: ReadableStream<UiChunk>): ReadableStream<UiChunk> {
  let calls = new Set<string>()
  let answered = new Set<string>()
  return stream.pipeThrough(new TransformStream<UiChunk, UiChunk>({
    transform(chunk, controller) {
      const id = chunk.toolCallId as string
      if (chunk.type === 'start-step') { calls = new Set(); answered = new Set() }
      else if (!chunk.providerExecuted && (chunk.type === 'tool-input-available' || chunk.type === 'tool-input-error')) calls.add(id)
      else if (chunk.type === 'tool-output-available' || chunk.type === 'tool-output-error') answered.add(id)
      else if (chunk.type === 'finish' && calls.size > 0 && [...calls].every(c => answered.has(c))) {
        controller.enqueue({ type: 'start-step' })
        controller.enqueue({ type: 'finish-step' })
        // The SDK publishes a step start only when something is written after it. Metadata is that
        // something: it is no part, and it is neither saved with the thread nor sent to the model.
        controller.enqueue({ type: 'message-metadata', messageMetadata: {} })
      }
      controller.enqueue(chunk)
    },
  }))
}

/** The reply's UI message stream, with the closing sentence when the loop stopped on a guard. `onError`
 *  makes the text of every other error, as `toUIMessageStream` takes it. */
export function coachUiStream(
  result: { toUIMessageStream: (o: { onError: (e: unknown) => string }) => ReadableStream<UiChunk> },
  onError: (e: unknown) => string,
  /** #4509: when given, a failed read of the reply ends it with an `error` part (see {@link withReadFailure}). */
  readFailure?: { signal?: AbortSignal; onFailure: (e: unknown) => string },
): ReadableStream<UiChunk> {
  let sawGuard = false
  // The closing step sits outside the guard reply, which is itself a step with no tool in it.
  const stream = withClosedLastStep(withGuardReply(
    result.toUIMessageStream({ onError: e => { if (isGuardError(e)) sawGuard = true; return onError(e) } }),
    () => sawGuard,
  ))
  return readFailure ? withReadFailure(stream, readFailure) : stream
}
