import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { rateLimit } from '@/lib/rate-limit'
import { getRepository } from '@/lib/data'
import { generateObject } from 'ai'
import { PROSE_FIELD_GUARDS } from '@/lib/ai/prompt-guards'
import { USER_TEXT_NOTE, promptSafeLine, sanitiseUserText } from '@trainingai/shared/ai/untrusted-text'
import { loggedGenerateObject } from '@/lib/ai/instrument'
import { reportAiFailure } from '@/lib/ai/retry'
import { aiPausedResponse } from '@/lib/ai/provider-paused'
import { isPersonLeaving, personLeftResponse } from '@/lib/ai/person-left'
import { z } from 'zod'
import { GeneratedProgramSchema } from '@trainingai/shared/validation/generated-program'
import type { GeneratedProgram, ChatMessage } from '@trainingai/shared/types/builder'
import { KNOWN_STYLES, GOAL_STYLE_RULES } from '@trainingai/shared/workout/known-styles'
import { exerciseMenuLine } from '@trainingai/shared/workout/exercise-menu-line'
import { buildEquipmentSet, equipmentEligible } from '@trainingai/shared/workout/equipment'
import { buildExerciseNameResolver } from '@trainingai/shared/workout/exercise-name-resolver'
import { cleanModelProgram, unmentionedExerciseChanges } from '@trainingai/shared/workout/model-program'
import { BuilderChatObjectSchema } from '@trainingai/shared/workout/model-output-schemas'
import { styleWorkSec, workingBudgetMin, TRANSITION_SEC_BARBELL, TRANSITION_SEC_STANDARD } from '@trainingai/shared/workout/duration-model'
import { activeInjuredMuscles, formatInjuryContext } from '@trainingai/shared/workout/injury-context'
import { excludeInjuredExercises } from '@trainingai/shared/workout/injury-substitution'
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { BUILDER_CHAT_HISTORY_MAX } from '@trainingai/shared/workout/builder-chat'
import { logError } from '@/lib/observability/log-error'

// Fully bounded by its own schema, unlike the coach routes: BUILDER_CHAT_HISTORY_MAX (20) history messages x 2,000 chars plus a
// 1,000-char message is under 50 KB. 256 KB is generous past that, and past it the request is refused.
const MAX_BODY_BYTES = 256 * 1024

// The longest chat message. The answer is held to it and the history is cut to it (#5073): the clients send
// each answer back as history, so a longer one must never stop the next message.
const CHAT_MESSAGE_MAX = 2000
/** How many exercise names a change line lists before "and N more". */
const NAMES_LISTED = 5

const nameList = (names: string[]) =>
  names.length > NAMES_LISTED + 1
    ? `${names.slice(0, NAMES_LISTED).join(', ')} and ${names.length - NAMES_LISTED} more`
    : names.join(', ')

/** The first `max` characters of `text`, never ending in half an emoji. */
const cutAt = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

/** `text` in at most `max` characters, ending at its last whole sentence, or at a word when that would lose
 *  more than half of it. */
function cutAtSentence(text: string, max: number): string {
  if (text.length <= max) return text
  if (max < 2) return ''
  const end = [...text.slice(0, max + 1).matchAll(/[.!?](?=\s)/g)].at(-1)?.index ?? -1
  return end + 1 >= max / 2 ? text.slice(0, end + 1) : `${cutAt(text, max - 1).replace(/\s+\S*$/, '')}…`
}

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  // F6: cap history content (the live `message` is already capped at 1000, ai-chat
  // caps history at 2000/turn) — an uncapped string is serialized straight into the
  // prompt, so a buggy/replayed client could ship a megabyte prompt.
  content: z.string().transform(text => cutAt(text, CHAT_MESSAGE_MAX)),
}).strict()

const RequestSchema = z.object({
  message: z.string().min(1).max(1000),
  program: GeneratedProgramSchema,
  chatHistory: z.array(ChatMessageSchema).max(BUILDER_CHAT_HISTORY_MAX),
  equipment: z.array(z.string()),
  goal: z.enum(['hypertrophy', 'strength+hypertrophy', 'powerbuilding', 'strength']).optional(),
  timePerSessionMinutes: z.number().int().min(20).max(180).nullable().optional(),
}).strict()


export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id

  if (!rateLimit(`builder-chat:${userId}`, 20, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again in an hour.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid input' }, { status: 400 })
  }
  const parsed = RequestSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })

  const { message, program, chatHistory, equipment, goal, timePerSessionMinutes } = parsed.data
  const repo = await getRepository()

  const [allExercises, userStyles, injuries] = await Promise.all([
    repo.listExerciseLibrary(),
    repo.listProgressionStyles(userId),
    repo.listInjuries(userId),
  ])
  const equipmentSet = buildEquipmentSet(equipment)
  // BF-68. Same exclusion as generate-program, and for the same reason: this route already took
  // free text, so asking it about a sore back often produced a sensible-looking swap — from luck,
  // not a rule, because the model was handed no injury record. Removing the exercises makes it a
  // rule. Note the swap can still be asked for explicitly and will now fail to find the exercise,
  // which is the correct outcome while the injury is unresolved.
  const injuredMuscles = activeInjuredMuscles(injuries)
  // RV-51 — `mergedInto` first: a merged duplicate is not a separate exercise, and this route was
  // relying on the same accident generate-program was. Handing the model both names invites a swap
  // between two rows that are the same movement.
  const availableExercises = excludeInjuredExercises(
    allExercises.filter(ex => !ex.mergedInto && equipmentEligible(ex.equipment, equipmentSet)),
    injuredMuscles,
  )
    .map(exerciseMenuLine)
    .join('\n')

  const styleMenu = userStyles.map(s => `  - "${s.name}"`).join('\n')

  const historyText = chatHistory
    .map((m: ChatMessage) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${sanitiseUserText(m.content)}`)
    .join('\n')

  // #4757: the program comes from the client, so its free text is cleaned to one line before it is
  // printed. Only the copy in the prompt is cleaned; the program the route answers with is not touched.
  const promptProgram: GeneratedProgram = {
    ...program,
    name: promptSafeLine(program.name),
    phaseStructureName: promptSafeLine(program.phaseStructureName),
    reasoning: promptSafeLine(program.reasoning),
    sessions: program.sessions.map(sess => ({
      ...sess,
      name: promptSafeLine(sess.name),
      icon: promptSafeLine(sess.icon),
      exercises: sess.exercises.map(ex => ({
        ...ex,
        name: promptSafeLine(ex.name),
        mainMuscles: ex.mainMuscles.map(promptSafeLine),
        secondaryMuscles: ex.secondaryMuscles.map(promptSafeLine),
        ...(ex.progressionStyleName !== undefined && { progressionStyleName: promptSafeLine(ex.progressionStyleName) }),
      })),
    })),
    phases: program.phases.map(ph => ({
      ...ph,
      name: promptSafeLine(ph.name),
      phaseType: promptSafeLine(ph.phaseType),
      ...(ph.primaryStyleName !== undefined && { primaryStyleName: promptSafeLine(ph.primaryStyleName) }),
    })),
  }

  const goalLabel = goal
    ? { hypertrophy: 'Hypertrophy', 'strength+hypertrophy': 'Strength + Hypertrophy', powerbuilding: 'Powerbuilding', strength: 'Strength' }[goal]
    : 'unknown'
  const goalStyleNote = goal && GOAL_STYLE_RULES[goal]
    ? `The user's goal is "${goalLabel}". Styles are assigned server-side by role (primary "${GOAL_STYLE_RULES[goal].primary}", secondary "${GOAL_STYLE_RULES[goal].secondary}", accessory "${GOAL_STYLE_RULES[goal].accessory}") — set progressionStyleName to those names and never invent others.`
    : 'Keep all progressionStyleName values exactly as they are in the current program.'

  // Compute minimum exercise count from the time budget so the AI doesn't strip sessions.
  // Same model as generate-program: weighted 60% primary (barbell worst case) / 40% accessory.
  let exerciseCountNote = ''
  if (timePerSessionMinutes) {
    const workTimeSec = workingBudgetMin(timePerSessionMinutes) * 60
    const rules = GOAL_STYLE_RULES[goal ?? ''] ?? GOAL_STYLE_RULES.hypertrophy
    const primaryStyle = KNOWN_STYLES.find(s => s.name === rules.primary) ?? KNOWN_STYLES[0]
    const accessoryStyle = KNOWN_STYLES.find(s => s.name === rules.accessory) ?? KNOWN_STYLES[0]
    const primarySec = styleWorkSec(primaryStyle.sets) + TRANSITION_SEC_BARBELL
    const accessorySec = styleWorkSec(accessoryStyle.sets) + TRANSITION_SEC_STANDARD
    const avgSecPerExercise = Math.round(0.6 * primarySec + 0.4 * accessorySec)
    const minExercises = Math.max(3, Math.floor(workTimeSec / avgSecPerExercise))
    // #5064: the floor is for a rebuild only, and never above what a day already holds. Printed on every
    // request as a rule to always meet, it had a one-for-one swap topping up a short day.
    const floors = promptProgram.sessions.map(sess => `${sess.name} ${Math.min(minExercises, sess.exercises.length)}`).join(', ')
    exerciseCountNote = `\nSESSION TIME BUDGET: ${timePerSessionMinutes} minutes fits about ${minExercises} exercises per session. This applies ONLY when the user asks to rebuild, recalculate or add volume; never add exercises to a session for any other request. When rebuilding or recalculating, do not reduce a session below this: ${floors}.`
  }

  // BF-68. Stating the injuries is the half the exclusion cannot do: the user should hear that the
  // program worked around a sore back, not just find no deadlifts in it. The route returns a
  // `generateObject` result and has no tools, so it CANNOT log an injury itself — pointing at the
  // surface that can is the honest version, and it is also the one that makes the constraint
  // outlive this generation, which is the entry's actual complaint.
  const injuryContext = formatInjuryContext(injuries, todayInTz(session.user.timezone ?? DEFAULT_TZ))
  const injuryNote = injuryContext
    ? `

ACTIVE INJURIES — every exercise involving these areas has already been removed from the list below,
so nothing you can pick will load them. Say which area you worked around when it affects a change:
${injuryContext}
${USER_TEXT_NOTE}`
    : `

The user has no injuries logged. If they describe one in their message, work around it in this
reply AND tell them to log it under Health → Injuries — otherwise the constraint applies only to
this conversation, and the daily workout prescription will keep programming the same movement.`

  const systemPrompt = `You are a fitness coach helping a user refine their workout program with science-backed volume targets. The user may ask to swap exercises, add/remove exercises, change sessions, or adjust volume.

CRITICAL — CHANGE ONLY WHAT WAS ASKED:
Return every session and exercise the user did not ask you to change exactly as it is. A swap replaces one exercise with one other and adds nothing. If something else would help, suggest it in your response and leave the program as it is.

CRITICAL — PROGRESSION STYLES:
${goalStyleNote}
NEVER change progressionStyleName values to a different style family unless the user explicitly asks to change the training goal, intensity, or style. If the user asks to "recalculate", "adjust volume", or "add more exercises", keep the existing styles intact.
${exerciseCountNote}
IMPORTANT VOLUME CONSTRAINTS:
- Hypertrophy: Each muscle should get 10–20 sets per week (optimal: 15–20)
- Strength: Each muscle should get 15–25 sets per week (optimal: 20–25)
- Powerbuilding / Strength+Hypertrophy: 15–20 sets per muscle at high intensity

When making changes, verify the program still distributes volume appropriately across the week. If a user asks to remove exercises, warn them if muscle volume will drop below 10 sets/week for that muscle.${injuryNote}`

  const userPrompt = `Current program (${program.sessions.length} sessions/week):
${JSON.stringify(promptProgram)}

Available exercises (name|muscles|equipment), filtered by user's equipment:
${availableExercises}

WEEKLY VOLUME CALCULATION EXAMPLE:
If "Chest" appears in: Session 1 (3 exercises, 12 sets) + Session 4 (1 exercise, 3 sets) = 15 sets/week for Chest
Aim for 10+ sets/week for each muscle group hit in this program (15–20 optimal for most goals). If one is under, say so; do not add exercises for it unless the user asked.

Available progression styles (use exact names):
${styleMenu}

Previous conversation:
${historyText || '(none)'}

User message: ${sanitiseUserText(message)}

When responding, mention if a change improves or worsens weekly volume balance. Each exercise in the returned program must include progressionStyleName (exact name from the list) and exerciseRole.`

  try {
    const { object: raw } = await loggedGenerateObject(
      { section: 'builder-chat', abortSignal: req.signal, userId, fingerprint: message },
      (signal, settings) => generateObject({
        ...settings,
        schema: BuilderChatObjectSchema,
        // #4757: the message is the person's request for changes, so it is cleaned to one plain line
        // (control and invisible characters, angle brackets) but not fenced as data: the data note
        // would tell the model to ignore the very request it is here to carry out.
        system: `${systemPrompt}\n\n${PROSE_FIELD_GUARDS}`,
        prompt: userPrompt,
        abortSignal: signal,
      }),
    )

    // The same cleaning `/api/generate-program` does (#3750): a paraphrased name ("bench press"
    // or "Press, Bench" for the library's "Bench Press") is kept under the library's spelling with
    // its muscles, where an exact-match filter here used to remove it. The resolver stops at case,
    // punctuation, plurals and word order: "Barbell Bench Press" is a different name to it. A name the library does not
    // hold is still dropped (F5): saved, it would carry no muscle assignments and under-count that
    // muscle in recovery, volume and the heatmaps.
    //
    // The resolver is built over the WHOLE library, not the equipment- and injury-filtered list
    // the prompt shows, because that is what the old filter matched against: the request's program
    // may hold an exercise the list no longer offers, and the model returns it unchanged.
    //
    // No icon fallback and no empty-session check: this route has never had either.
    const resolver = buildExerciseNameResolver(allExercises)
    const { sessions, dropped } = cleanModelProgram(raw.program.sessions, {
      resolver,
      goal,
      styleIdByName: new Map(userStyles.map(s => [s.name, s.id])),
    })
    const updatedProgram: GeneratedProgram = { ...program, ...raw.program, sessions }

    // #5064: the answer is what the person reads before the draft changes under them, so an exercise that
    // came or went without being named there is named here.
    const notesFor = (answer: string) => {
      const { added, removed } = unmentionedExerciseChanges(program.sessions, sessions, { resolver, answer, dropped })
      return [
        dropped.length > 0 ? `(Removed ${dropped.length} exercise${dropped.length > 1 ? 's' : ''} not in the exercise library.)` : null,
        added.length > 0 ? `Also added: ${nameList(added)}.` : null,
        removed.length > 0 ? `Also removed: ${nameList(removed)}.` : null,
      ].filter(Boolean).join('\n\n')
    }
    // The model's text gives way to the lines the app adds. A name it loses in the cut is then unsaid, so
    // the lines are worked out again from what is left.
    let said = raw.response
    let notes = notesFor(said)
    while (said.length > 1 && [said, notes].filter(Boolean).join('\n\n').length > CHAT_MESSAGE_MAX) {
      said = cutAtSentence(raw.response, Math.max(0, Math.min(said.length - 1, CHAT_MESSAGE_MAX - notes.length - 2)))
      notes = notesFor(said)
    }
    const response = cutAt([said, notes].filter(Boolean).join('\n\n'), CHAT_MESSAGE_MAX)

    return NextResponse.json({
      response,
      program: updatedProgram,
    })
  } catch (err) {
    if (isPersonLeaving(err, req.signal)) return personLeftResponse()
    reportAiFailure(err, { userId, url: '/api/builder-chat' })
    logError('[builder-chat] Gemini error:', err)
    return aiPausedResponse(err) ?? NextResponse.json({ error: 'Failed to process request. Please try again.' }, { status: 500 })
  }
}
