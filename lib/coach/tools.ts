import { tool } from 'ai'
import { z } from 'zod'
import type { WorkoutRepository } from '@/lib/data/repository'
import { ChoiceListSchema, ChangePreviewSchema, HandoffSchema, NumberDialSchema, ChartSchema, PlanCardSchema } from './widgets'
import { CoachPatchSchema, fillChangeIds, patchChangeSchemaForDomains } from './patch'
import { COACH_SCOPES, pickTools, type CoachScope } from './scopes'
import { ownTargetFromGoals } from '@trainingai/shared/nutrition/calorie-budget'
import { injurySafeAlternatives } from '@trainingai/shared/workout/injury-substitution'
import { activeInjuries, activeInjuredMuscles } from '@trainingai/shared/workout/injury-context'
import { USER_TEXT_NOTE, promptSafeLine } from '@trainingai/shared/ai/untrusted-text'

/** Most injuries the lookup lists: the same cap as the always-on injury context (`lib/ai-chat/context.ts`). */
const MAX_TOOL_INJURIES = 8
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { earlyDeloadApplies } from '@trainingai/shared/phase-engine'
import { getDb, ensureSchema } from '@/lib/data/postgres/client'
import { ExerciseContextSchema, readExerciseContext } from './context'
import { checkChart, refusedChartsThisTurn } from './chart-check'
import { CHART_LIMIT_ERROR, COACH_MAX_REFUSED_CHARTS } from './step-limit'

/**
 * The widget tools, plus the one read tool they cannot work without.
 *
 * Except `renderChart` (#4406), no widget tool has an `execute`. That is the whole mechanism: a tool without `execute` is a
 * **client-side tool** — the SDK validates the model's arguments against the schema (retrying the
 * model on a mismatch), streams the call to the client, and suspends the conversation until the
 * client supplies a result via `addToolResult`. Typed payload out, the user's answer back in.
 *
 * Do not give a widget that asks the user something an `execute` to "make it work server-side". An
 * `execute` would feed the result back to the model and the turn would continue without ever
 * pausing for the user, which is the opposite of a widget. `renderChart` asks nothing, so it is the
 * one that runs on the server: it checks the model's numbers before the phone draws them.
 */
/**
 * The scope's narrowed schemas (LA-47).
 *
 * Rebuilt per request rather than defined once, because that is what makes a scope a boundary
 * instead of a suggestion: the SDK validates the model's arguments against whatever schema it was
 * given and retries on a mismatch, so a nutrition-scoped Coach naming `source: "sessions"` fails
 * validation — it is not a request anything downstream has to refuse. On the general scope the
 * narrowed enums equal the full ones, so nothing changes.
 */
function scopedSchemas(scope: CoachScope, activeProgramId: () => Promise<string | null>) {
  const choiceList = ChoiceListSchema.extend({
    source: z.enum(scope.choiceSources as [string, ...string[]]).optional(),
  })
  // #3896 step 5: the lift_preference variants join the union only when this scope offers the domain,
  // so a client that never declares it sends the model the tool JSON it always did.
  // #4449: and a scope's change tools carry only the variants of its own domains (a nutrition chat holds
  // no exercise, deload or injury variant), the dial only the numeric ones.
  // #5149: a phase or early-deload proposal names the program it was drawn for. The server fills it in as
  // the proposal is read, so the card is saved with it whatever the model said. The tool JSON is unchanged.
  // Not `async`: every other proposal passes straight through, with no read and nothing to await. With no
  // active program, or a failed read, the id is left empty (never the one the model wrote): an unstamped card
  // is checked against its own age when it is applied.
  const stampProgram = (patch: unknown) => {
    const domain = (patch as { domain?: unknown } | null)?.domain
    if (domain !== 'program_phase' && domain !== 'early_deload') return patch
    const stamped = (targetId: string | null) => ({ ...(patch as object), targetId })
    return activeProgramId().then(stamped, () => stamped(null))
  }
  const patchFor = (numericOnly: boolean) =>
    z.preprocess(stampProgram, CoachPatchSchema.omit({ updatesShown: true }).extend({
      domain: z.enum(scope.patchDomains as [string, ...string[]]),
      // #5065: missing or repeated ids are filled in before the check. The tool JSON is the array's, unchanged.
      changes: z.preprocess(fillChangeIds, z.array(patchChangeSchemaForDomains(scope.patchDomains, { numericOnly })).min(1).max(8)),
    }))
  return {
    choiceList,
    changePreview: ChangePreviewSchema.extend({ patch: patchFor(false) }),
    numberDial: NumberDialSchema.extend({ patch: patchFor(true) }),
  }
}

/**
 * #3896 step 5. What the model may say about a lift: which lift (an id) and which enumerated change.
 * It never writes a weight, a percentage or a set count; the app works those out and shows them.
 * Offered only when the client renders the domain.
 */
const LIFT_PREFERENCE_DESCRIPTION = [
  '· "lift_preference" — how ONE lift is prescribed, in every session it is in. Use it when the user',
  '  asks to change a lift\'s reps, weight, sets or rest. `targetId` is the session EXERCISE id (from',
  '  the context the app gave you, getProgramStructure or getExerciseContext). Fields:',
  '  "repRange" — `to` is the range the user said as "low-high" ("12-15"), or "more_reps" /',
  '  "fewer_reps" when they gave no numbers (the app works the range out; "higher reps, lower weight"',
  '  is "more_reps"). Lasts until changed.',
  '  "restSec" — `to` is the rest the user said, in whole seconds. Lasts until changed.',
  '  "nextLoadStep" — `to` "lighter" or "heavier": one plate, for the next workout of this lift only.',
  '  "setsDelta" — `to` 1 or -1: one set more or fewer, for the next workout only.',
  '  `from` is the current value from getExerciseContext\'s `preference` (null when none).',
  '  Never put a weight, a percentage or a number of sets in a change: the app computes the new',
  '  weight and shows it on the card. Propose one only when the user asked for it.',
]

export function buildWidgetTools(
  repo: WorkoutRepository,
  userId: string,
  scope: CoachScope = COACH_SCOPES.general,
  tz: string = DEFAULT_TZ,
) {
  const scoped = scopedSchemas(scope, async () => (await repo.getActiveProgram(userId))?.id ?? null)
  // #3896 step 5: only for a client that renders it (`withClientDomains`). Without it, every
  // description below is exactly what it was.
  const liftPreference = scope.patchDomains.includes('lift_preference')
  const all = {
    /**
     * Why this exists: without it the model has no source of real ids and **invents them**.
     * Measured on the first end-to-end run of this route — asked "I want to change my workout",
     * it produced a perfectly-formed ChoiceList whose option ids were `push-123`, `pull-456`,
     * `legs-789`. The apply path refuses an unknown target so nothing unsafe could follow, but the
     * widget was a dead end: every option resolved to a row that does not exist.
     *
     * A system-prompt instruction not to invent ids is necessary and not sufficient. The fix is to
     * give the model somewhere to get them.
     */
    getProgramStructure: tool({
      description:
        "The user's active program: every session and every exercise in it, each with the database id needed to reference it. Call this before showing any list of sessions or exercises, or before proposing a change to one. Never invent an id.",
      inputSchema: z.object({}),
      async execute() {
        const program = await repo.getActiveProgram(userId)
        if (!program) return { program: null, note: 'No active program.' }
        // #3895: under the AI plan an exercise's progression style reaches nothing, so it is not
        // offered — no styleId to propose from, and a note saying why.
        const aiPlan = program.phaseMode === 'ai_dynamic'
        return {
          ...(aiPlan ? { note: 'The AI plan sets the sets and loads, so progression styles are not used and cannot be changed.' } : {}),
          program: {
            id: program.id,
            name: promptSafeLine(program.name),
            phaseMode: program.phaseMode,
            sessions: program.sessions
              .slice()
              .sort((a, b) => a.position - b.position)
              .map(s => ({
                id: s.id,
                name: promptSafeLine(s.name),
                exercises: s.exercises
                  .slice()
                  .sort((a, b) => a.position - b.position)
                  .map(e => ({
                    id: e.id,
                    name: promptSafeLine(e.exerciseName),
                    position: e.position,
                    ...(aiPlan ? {} : { styleId: e.styleId ?? null }),
                    muscleGroups: e.muscleGroups.map(promptSafeLine),
                  })),
              })),
          },
        }
      },
    }),

    /**
     * The `from` side of every goal and injury change.
     *
     * Same lesson as `getProgramStructure`: in Phase 1 the model invented ids because nothing gave
     * it real ones. Goals, macro targets and active injuries are all things it would otherwise have
     * to remember or guess, and a wrong `from` is not harmless — it makes the apply path refuse the
     * patch as stale, which reads to the user as the feature being broken.
     */
    getGoalsAndInjuries: tool({
      description:
        "The user's current goals (steps, calories, water), macro targets, any active injuries with their ids, and whether a deload week is currently running. Call this before proposing a change to any of them — every `from` value must come from here, and marking an injury recovered needs its id as targetId.",
      inputSchema: z.object({}),
      async execute() {
        const [goals, targets, injuries, program] = await Promise.all([
          repo.getUserGoals(userId),
          repo.getNutritionTargets(userId),
          repo.listInjuries(userId),
          repo.getActiveProgram(userId),
        ])
        return {
          /** The `from` side of an `early_deload` patch. */
          deloadRunning: program?.earlyDeloadWeekStart != null && earlyDeloadApplies(program.phaseMode),
          goals: {
            stepsGoal: goals.stepsGoal,
            // Issue 2622. The user's OWN calorie target, or null when the worked-out budget rules.
            // The retired typed goal is never shown as a calorie goal.
            calorieGoal: ownTargetFromGoals(goals),
            waterGoalMl: goals.waterGoalMl,
          },
          macroTargets: targets
            ? { calories: targets.calories ?? null, proteinG: targets.proteinG ?? null, carbsG: targets.carbsG ?? null, fatG: targets.fatG ?? null }
            : null,
          // At most eight, as the always-on injury context lists them. The note stays whole: the model
          // has to give the stored note as `from`. It is the person's own text, so it is marked as such.
          activeInjuries: activeInjuries(injuries)
            .slice(0, MAX_TOOL_INJURIES)
            .map(i => ({ id: i.id, muscleName: i.muscleName, severity: i.severity, notes: i.notes ?? null, since: i.startedDate })),
          activeInjuriesNote: USER_TEXT_NOTE,
        }
      },
    }),

    /**
     * The tool whose absence dead-ended the swap flow.
     *
     * Observed on-device 2026-08-09: the user asked to change an exercise, picked one from the
     * list, and got a prose question — "what would you like to replace it with?" — and no widget.
     * Reproduced locally. The model was not misbehaving: nothing exposed the exercise catalogue, so
     * a list of candidates was not something it *could* draw. A picker needs a source of options.
     *
     * Matching reuses `injurySafeAlternatives` rather than re-deriving "same main muscle" here —
     * one formula, one place — which also makes every suggestion injury-aware for free.
     */
    findSwapCandidates: tool({
      description:
        'Exercises the user could swap an exercise FOR. Pass the session exercise id from getProgramStructure. Returns catalogue exercises training the same main muscles, excluding anything that loads an injured area. Call this before showing a list of replacements — without it you have no real exercise names or ids and must not invent them. Optional `query` narrows by name when the user asked for something specific ("something with dumbbells").',
      inputSchema: z.object({
        exerciseId: z.string().min(1),
        query: z.string().max(60).optional(),
      }),
      async execute({ exerciseId, query }) {
        const program = await repo.getActiveProgram(userId)
        const current = program?.sessions
          .flatMap(s => s.exercises)
          .find(e => e.id === exerciseId)
        if (!current) return { candidates: [], note: 'No such exercise in the active program.' }

        const [library, injuries] = await Promise.all([
          repo.listExerciseLibrary(),
          repo.listInjuries(userId),
        ])
        const entry = library.find(e => e.name === current.exerciseName)
        const mainMuscles = entry
          ? entry.muscles.filter(m => m.role === 'main').map(m => m.muscle)
          : current.muscleGroups
        const injured = activeInjuredMuscles(injuries)

        const matches = injurySafeAlternatives(
          { name: current.exerciseName, mainMuscles },
          injured,
          library,
          200,
        )
        const q = query?.trim().toLowerCase()
        const filtered = q ? matches.filter(e => e.name.toLowerCase().includes(q)) : matches

        return {
          replacing: promptSafeLine(current.exerciseName),
          avoidingInjuries: injured,
          candidates: filtered.slice(0, 12).map(e => ({
            id: e.id,
            name: promptSafeLine(e.name),
            mainMuscles: e.muscles.filter(m => m.role === 'main').map(m => promptSafeLine(m.muscle)),
            equipment: e.equipment.map(promptSafeLine),
          })),
        }
      },
    }),

    /**
     * #3896 step 2: one lift's facts, so "too heavy" is judged from what was planned and done rather
     * than inferred from weights alone. Read-only. The id is the model's, so it is ownership-checked
     * by the same join the apply path uses (`loadTarget`) before anything reads by it; a foreign or
     * unknown id gets the same answer as a missing one. The result is checked against
     * `ExerciseContextSchema` on the way out, and every number in it is a stored one — none of it
     * gates anything; a change still goes through proposeChange and the server's own preview.
     */
    getExerciseContext: tool({
      description:
        "One exercise in the user's program: its stored next plan (sets, reps, % of 1RM, rest, and the bar weight that gives), and its last two logs with what was planned against what was done and the rest before each set. Pass the session exercise id from getProgramStructure or from the context the app gave you. Call this before discussing whether a lift is too heavy or too light, or before proposing a change to one. Read-only.",
      inputSchema: z.object({ sessionExerciseId: z.string().min(1).max(64) }),
      outputSchema: z.union([
        z.object({ found: z.literal(true), exercise: ExerciseContextSchema }),
        z.object({ found: z.literal(false), note: z.string() }),
      ]),
      async execute({ sessionExerciseId }) {
        const missing = { found: false as const, note: 'No such exercise in the user\'s program.' }
        // Not a uuid cannot be a row, and Postgres would throw on the cast rather than match nothing.
        if (!z.uuid().safeParse(sessionExerciseId).success) return missing
        await ensureSchema()
        const exercise = await readExerciseContext(getDb(), repo, userId, sessionExerciseId, tz, undefined, { preference: liftPreference })
        return exercise ? { found: true as const, exercise: ExerciseContextSchema.parse(exercise) } : missing
      },
    }),

    renderChoiceList: tool({
      description: [
        'Show the user a list to pick from instead of asking them to type a name.',
        '',
        '**Prefer `source` and write NO options.** The app fills the rows from the database itself,',
        'which is faster for the user and cannot go wrong:',
        '· source "sessions" — every session in the program. No sourceId.',
        '· source "exercises" — exercises to choose between. sourceId = a session id to limit it to',
        '  that session; omit sourceId for every exercise in the program, which is what you want',
        '  when the user said "change an exercise" without naming a day. Add `query` with the words',
        '  the user used ("pulldown") to show only the exercises whose name contains them — use it',
        '  when the name they gave matches more than one.',
        '· source "swap_candidates" — replacements for an exercise. sourceId = the session exercise',
        '  id. Same matching as findSwapCandidates, so you do NOT need to call that tool first when',
        'you are only going to show the list.',
        '',
        'Write `options` yourself ONLY for a list the app cannot derive — a chart legend, a set of',
        'judgement calls. Then every id must come from a tool result; an invented one produces a',
        'list the user cannot act on.',
        '',
        'Do not use this at all when the user has already been specific enough to act on.',
      ].join(' '),
      inputSchema: scoped.choiceList,
    }),

    renderChart: tool({
      description: [
        'Draw a chart in the conversation. Use it when the answer is a series the user asked to',
        'see — a trend over time, a comparison between a handful of things — instead of listing',
        'the numbers in prose. If they said "on a chart", "show me", or "graph", they want this.',
        '',
        'Every number must come from a tool result. `labels` are the x-axis categories (dates,',
        'exercise names) and each dataset\'s `data` lines up with them one for one. "line" for',
        'anything over time, "bar" to compare separate things, "pie" only for parts of a whole.',
        '',
        'It asks nothing. Write one short sentence saying what the data shows (not "Let me draw that"),',
        'then call it in the same turn: the chart ends the reply, so call both charts in that turn if there',
        'are two. Do NOT also list the same numbers in text, and do NOT follow it with a choice list of',
        'the same items unless the user actually has to pick one.',
        '',
        'The app checks every value against the tool results of this reply and refuses a chart with',
        'a number it cannot find, with the numbers listed. A sum, average or percentage you worked out',
        'yourself is such a number: read a tool that returns it, or say it in words. A chart must be one field',
        "of one result (for example every `weightKg`) labelled with those rows' dates or names, or a few single",
        'figures labelled by their field or subject name. A day with no value is skipped in every series, and its label too.',
        'Muscles or lifts can share one chart: one series each, the same field from one result, under dates all of them have,',
        'each series named for its muscle or lift. If the chart shows less than was asked, say what is missing.',
      ].join(' '),
      inputSchema: ChartSchema,
      // #4406: runs here, not on the phone. `messages` is the conversation plus every step of this
      // reply so far, so the read results the chart must come from are in it.
      async execute(chart, { messages }) {
        // Two refusals end the charts of this reply: the model is told to answer in words, and a call it
        // makes anyway is refused here without running the check again.
        if (refusedChartsThisTurn(messages) >= COACH_MAX_REFUSED_CHARTS)
          throw new Error(`${CHART_LIMIT_ERROR} Two charts were refused. Answer in words from the tool results.`)
        const verdict = checkChart(chart, messages)
        if (!verdict.ok) throw new Error(verdict.message)
        return verdict.output
      },
    }),

    showMealPlan: tool({
      description: [
        "Show the user their meal plan as a card, with a button that copies every meal into My",
        'Foods. Use it when they ask what is on their plan, after you have helped them change it,',
        'and whenever a planning conversation reaches its end — the plan is disposable and the',
        'saved meals are what survives it, so this is how a meal-plan conversation finishes.',
        '',
        'Call getMealPlan first: if it returns available:false there is nothing to show, so say so',
        'and offer to help them build one instead of calling this.',
        '',
        'Do NOT write the meals out. This tool takes a title and nothing else — the app fills in',
        'every meal, its calories and its ingredient count from the plan it already holds, which is',
        'faster than you typing them and cannot disagree with what is stored. Omit planId for their',
        'active plan, which is what "my plan" means; pass one only when they asked about a',
        'different plan you read from getMealPlan.',
      ].join(' '),
      inputSchema: PlanCardSchema,
    }),

    handOff: tool({
      description:
        "Point the user at the screen that does something you cannot. Use for building a whole new program (program_builder), logging a run or activity (log_activity), account and profile settings (profile), or logging food (nutrition). Say in one sentence why it is not something you do, then hand off — do not apologise, and offer the nearest thing you CAN do afterwards.",
      inputSchema: HandoffSchema,
    }),

    askForNumber: tool({
      description:
        'Let the user set a single number on a dial instead of typing it. Use when they asked for a change without saying how much — "bump my calories a bit" has no number in it. If they DID give a number, skip this and use proposeChange. One change only, and `from` must be the current value from getGoalsAndInjuries.',
      inputSchema: scoped.numberDial,
    }),

    proposeChange: tool({
      // The worked example is not decoration. Measured on the first run of this route, the model
      // took three attempts to produce a valid patch — first `{field:"name",newValue:…}`, then a
      // change missing `id` and `from`. The schema rejected both and the SDK retried, so nothing
      // invalid ever reached the client, but each retry is a round-trip the user waits through.
      description: [
        "Propose a change to the user's program and show it for confirmation. Nothing is written",
        'until the user confirms — you are proposing, not applying.',
        '',
        'Each change needs exactly four keys: `id` (any short unique string of your own), `field`,',
        '`from` (the CURRENT value, read from a tool result — never remembered), and `to`.',
        '',
        'Pick the `domain` and use only its fields:',
        '· "session_exercise" — fields "exerciseName", "styleId", "position", "removed".',
        ...(liftPreference
          ? ['  `targetId` is the session EXERCISE id from getProgramStructure. Reps, sets, load and rest',
             '  are changed through "lift_preference" below, never here.']
          : ['  `targetId` is the session EXERCISE id from getProgramStructure. There is NO field for',
             '  sets, reps, percentage or rest — those are not stored on the exercise.']),
        '  Never propose "styleId" when getProgramStructure gives phaseMode "ai_dynamic": the AI plan',
        '  replaces the progression style there, and the app refuses the change.',
        '  If the user names a replacement that findSwapCandidates did NOT return and that is not',
        '  in the catalogue at all (say "Jefferson curl"), you can still swap to it: add a second',
        '  change with field "newExerciseMuscles" whose `to` is the MAIN muscles it trains, comma',
        '  separated ("Hamstrings, Lower back"), and optionally "newExerciseEquipment"',
        '  ("Barbell"). That creates the exercise and swaps to it in one confirmation. Those',
        '  muscles drive deload and recovery, so give the real ones and let the user check them.',
        '· "nutrition_targets" — fields "calories", "proteinG", "carbsG", "fatG". `targetId` is null.',
        '  "calories" here is the rest-day figure the macro grams are fitted to; it does NOT change the',
        '  calorie budget the app shows. To change that budget, use user_goals "calorieGoal".',
        '· "user_goals" — fields "stepsGoal", "calorieGoal", "waterGoalMl". `targetId` is null.',
        '  "calorieGoal" is the user\'s OWN daily calorie target (800-10,000 kcal): while it is set it IS',
        '  the calorie budget on every screen, in place of the worked-out one. `from` is the current own',
        '  target from getGoalsAndInjuries, or null when none is set; `to` null clears it back to the',
        '  worked-out budget. Propose it only when the user asks to set or change their own target.',
        '  Never use it to "fix" the budget: that follows their goal, weight and movement.',
        '· "injury" — fields "muscleName", "severity" ("mild"/"moderate"/"severe"), "notes",',
        '  "resolved". `targetId` is null when logging a new one, and the injury id from',
        '  getGoalsAndInjuries when marking one recovered. To change an injury already logged, give its',
        '  stored area, severity and notes from getGoalsAndInjuries as `from`. One whose stored area is',
        '  not a listed muscle can only be marked recovered here. "notes" is added to the stored note.',
        '  Only when that note is wrong, set "correction": true and give the whole corrected note as `to`.',
        '· "early_deload" — one field, "deloadNow". `targetId` is null. `to` true starts a deload',
        '  week today, false cancels one already running; `from` is `deloadRunning` from',
        '  getGoalsAndInjuries. You do NOT choose the date — the app stamps today in the user\'s own',
        '  timezone. Use this when they say they are beaten up, need a lighter week, or ask to',
        '  deload now.',
        ...(liftPreference ? LIFT_PREFERENCE_DESCRIPTION : []),
        '· "program_phase" — fields "phaseSetId", "sessionsPerCycle", "phaseMode". `targetId` is',
        '  null. This one is heavier than the others: it can move the user backwards through a',
        '  block they have already earned, so it gets its own confirmation screen. Propose it only',
        '  when the user clearly asked to change their periodisation, never as a suggestion.',
        '',
        'Example: {"kind":"change_preview","title":"Swap Deadlift","patch":{"domain":"session_exercise",',
        '"targetId":"<exercise id>","changes":[{"id":"c1","field":"exerciseName",',
        '"from":"Barbell Deadlift","to":"Romanian Deadlift"}]}}',
        '',
        'Logging an injury records it and nothing else — the app already works injuries into what it',
        'prescribes. Do not offer to remove or swap exercises because of one.',
        '',
        'Do not describe what the change will cost; the app measures that itself and shows it.',
      ].join(' '),
      inputSchema: scoped.changePreview,
    }),
  }

  // `getProgramStructure` and `findSwapCandidates` are read tools that live here rather than in
  // `lib/ai-chat/tools.ts`, so they are filtered by the same list — a scope that withholds the
  // widgets that need an exercise id has no use for the tool that supplies one.
  return pickTools(all, [...scope.widgetTools, ...(scope.readTools ?? Object.keys(all))])
}
