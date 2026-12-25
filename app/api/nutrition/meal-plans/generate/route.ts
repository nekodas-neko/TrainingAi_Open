import { NextResponse } from 'next/server'
import { z } from 'zod'
import { budgetProvenance } from '@trainingai/shared/nutrition/calorie-balance'
import { generateObject } from 'ai'
import { userTextBlock, USER_TEXT_NOTE } from '@trainingai/shared/ai/untrusted-text'
import { withoutRestrictedFoods, foodRestrictions } from '@trainingai/shared/nutrition/restricted-foods'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { loggedGenerateObject, contentKey } from '@/lib/ai/instrument'
import { reportAiFailure } from '@/lib/ai/retry'
import { aiPausedResponse } from '@/lib/ai/provider-paused'
import { errorLog } from '@trainingai/shared/logger'
import { isPersonLeaving, personLeftResponse } from '@/lib/ai/person-left'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { computeEnergyBalance } from '@/lib/health/energy-balance-service'
import { reconcileDailyMacros, carbsFromRemainder } from '@trainingai/shared/nutrition/goal-recommendation'
import {
  splitMacrosAcrossMeals, suggestMealCount, minutesToTime,
  MEAL_COUNT_MIN, MEAL_COUNT_MAX,
} from '@trainingai/shared/nutrition/meal-split'
import type { MealPlanDayType, NutritionIngredient } from '@trainingai/shared/types/nutrition'
import { sumIngredients } from '@trainingai/shared/nutrition/scan-totals'
import { scaleWithTopUp } from '@/lib/nutrition/meal-top-up'
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients'
import { selectLibraryMeals } from '@trainingai/shared/nutrition/library-match'
import { planNameFromMeals, restDayCarbLine } from '@trainingai/shared/nutrition/plan-naming'
import { macrosForDayType } from '@trainingai/shared/nutrition/rest-day-macros'
import { NutritionIngredientsSchema, SavedNutritionIngredientsSchema } from '@trainingai/shared/validators/nutrition-ingredient'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse } from '@/lib/api/route-errors'
import { PROSE_FIELD_GUARDS } from '@/lib/ai/prompt-guards'
import { DraftSchema } from '@trainingai/shared/nutrition/model-output-schemas'
import { resolveModelIngredients } from '@/lib/nutrition/ingredient-densities'
import { mealTargetsText } from '@/lib/nutrition/meal-targets-text'

// The schema's own caps total well under 100 KB (200 excluded foods x 80 chars is the largest
// array). 256 KB is generous past that.
const MAX_BODY_BYTES = 256 * 1024

/**
 * Generate a meal-plan DRAFT. Persists nothing — the client reviews and then POSTs to
 * /api/nutrition/meal-plans.
 *
 * The division of labour matters here. The model picks foods and describes meals; it does NOT
 * decide the numbers. Calorie and macro targets come from the energy-balance service, and the
 * per-meal split comes from `splitMacrosAcrossMeals`. The model's own figures are discarded and
 * replaced with the computed ones, so a plan can never quietly drift from the user's target
 * because the model did arithmetic badly.
 */

const RATE_LIMIT_PER_HOUR = 10

const RequestSchema = z.object({
  mealCount: z.number().int().min(MEAL_COUNT_MIN).max(MEAL_COUNT_MAX).optional(),
  trainingTime: z.string().regex(/^\d{1,2}:\d{2}$/).nullable().optional(),
  stores: z.array(z.string().max(60)).max(20).optional(),
  excludedFoods: z.array(z.string().max(80)).max(200).optional(),
  /** Ask for a training/rest split rather than one set of macros for every day. */
  splitTrainingRest: z.boolean().optional(),
  /** Saved meals to keep verbatim, in slot order. The model fills whatever slots are left. */
  keepSavedMealIds: z.array(z.string().uuid()).max(6).optional(),
  /**
   * Search the saved-meal library for every unpinned slot before asking the model (BF-11g).
   *
   * A boolean, not a list of ids: the route already lists the library server-side, so "use all my
   * saved meals" costs zero payload — and, unlike a list, cannot name another user's meal.
   */
  useLibrary: z.boolean().optional(),
  /** Free-text descriptions of meals the user already eats, to steer the rest of the plan. */
  usualMeals: z.array(z.string().max(200)).max(10).optional(),
  /**
   * Meals the user typed whose macros were looked up client-side, to be kept verbatim alongside
   * `keepSavedMealIds`. Validated here rather than trusted: this is a client body reaching a write
   * path, and the ingredients are what every later portion calculation runs on.
   */
  keepMeals: z.array(z.object({
    name: z.string().min(1).max(200),
    ingredients: SavedNutritionIngredientsSchema,
  }).strict()).max(6).optional(),
}).strict()

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Matches the sibling AI routes — an expensive route gets its limit at creation, not later.
  if (!rateLimit(`${userId}:meal-plan-generate`, RATE_LIMIT_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: 'Too many requests — try again shortly.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = RequestSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  const input = parsed.data

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()
  // A balance that lost a read gives a lower budget, and that figure would be stored as the plan's
  // target (#4516). The names stay in the server log; the client gets one plain sentence.
  const failedReads = new Set<string>()
  const [balance, targets, restrictions, currentWeightKg, savedMeals, mealTypes] = await Promise.all([
    computeEnergyBalance(repo, userId, tz, todayInTz(tz), read => { failedReads.add(read) }),
    repo.getNutritionTargets(userId),
    repo.listUserDietaryRestrictions(userId),
    // CURRENT weight, not `users.weight_goal_kg` — the meal-count suggestion is protein per kg of
    // the body doing the eating, and the goal weight would skew it by however far off target
    // the user is. Q-330: `getBodyMetricsBaseline` reads `asc(date)`, i.e. the FIRST weight ever
    // logged, which is the opposite of what that sentence asks for.
    repo.getMostRecentConfirmedWeightKg(userId),
    // Fetched when EITHER flag needs it. It used to be pinned-meals only, which would have made
    // `useLibrary` silently do nothing — the query is skipped on the common path, not on this one.
    input.keepSavedMealIds?.length || input.useLibrary ? repo.listSavedMeals(userId) : Promise.resolve([]),
    // The slot windows a library match filters on. Already user-configured; this is not a second
    // definition of "which meal is this".
    input.useLibrary ? repo.listMealTypes(userId) : Promise.resolve([]),
  ])

  if (failedReads.size > 0) {
    errorLog(new Error('meal plan refused: energy balance lost a read'), 'API /nutrition/meal-plans/generate', { reads: [...failedReads].sort() })
    return NextResponse.json(
      { error: 'Could not work out your calorie target right now. Try again in a moment.' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }

  // Meals the user already eats, converted to the same ingredient shape the model produces so the
  // portion scaler treats them identically. Ownership comes from listSavedMeals being user-scoped —
  // an id belonging to someone else simply does not match.
  const kept = [
    ...(input.keepSavedMealIds ?? [])
      .map(id => savedMeals.find(m => m.id === id))
      .filter((m): m is NonNullable<typeof m> => m != null)
      .map(m => ({ id: m.id as string | null, name: m.name, ingredients: savedMealToIngredients(m) })),
    // Typed meals carry no library id — they are not in the library yet, which is exactly why the
    // review step offers to save them.
    ...(input.keepMeals ?? []).map(m => ({ id: null, name: m.name, ingredients: m.ingredients })),
  ].filter(m => m.ingredients.length > 0)

  // Issue 2622. A plan is sized to the day's still-day budget (no movement counted) — the budget
  // function's own `base`, which is the user's own target when they set one. This route never
  // derives a number of its own; the saved `nutrition_targets.calories` no longer sizes anything.
  const dailyCalories = balance.balance ? budgetProvenance(balance.balance).base : null
  if (dailyCalories == null) {
    return NextResponse.json(
      { error: 'No calorie budget yet — add your weight, height, date of birth and sex in Profile.' },
      { status: 400 },
    )
  }
  // Saved macros are not guaranteed to sum to the saved calorie goal — nothing on the targets
  // screen enforces it. Planning against both unreconciled is unsatisfiable by construction, so
  // calories win and carbs take the remainder. `adjusted` is passed to the client to say so.
  const {
    proteinG: dailyProtein, carbsG: dailyCarbs, fatG: dailyFat, adjusted: macrosAdjusted,
  } = reconcileDailyMacros(dailyCalories, {
    proteinG: targets?.proteinG ?? Math.round(dailyCalories * 0.3 / 4),
    fatG: targets?.fatG ?? Math.round(dailyCalories * 0.25 / 9),
    carbsG: targets?.carbsG ?? carbsFromRemainder(
      dailyCalories,
      targets?.proteinG ?? Math.round(dailyCalories * 0.3 / 4),
      targets?.fatG ?? Math.round(dailyCalories * 0.25 / 9),
    ),
  })

  const mealCount = input.mealCount
    ?? suggestMealCount(dailyProtein, currentWeightKg ?? 0)
    ?? 3

  // §2/§3.2 — more pins than slots. `kept` took the first slots and the rest vanished with no word
  // to the client, so a plan that quietly lost a meal the user had explicitly asked to keep looked
  // like a bug in the pinning. Cap here and SAY what was dropped; a client that skips the prompt
  // still gets a coherent plan.
  const droppedPins = kept.slice(mealCount).map(k => k.name)
  if (droppedPins.length > 0) kept.length = mealCount

  const allergies = restrictions.filter(r => r.severity === 'allergy').map(r => r.label)
  const avoid = restrictions.filter(r => r.severity === 'avoid').map(r => r.label)

  const dayTypes: MealPlanDayType[] = input.splitTrainingRest ? ['training', 'rest'] : ['all']

  // BF-11g — the library pass, before the model is asked for anything.
  //
  // Slots are split again per variant below (a rest day shifts carbs), but the CHOICE of meal is
  // one decision for the whole plan: the same ingredient list serves both variants and is rescaled
  // per variant, exactly as a pinned meal already is. So the match runs once, against the
  // unshifted slots.
  const dailyMacros = { calories: dailyCalories, proteinG: dailyProtein, carbsG: dailyCarbs, fatG: dailyFat }
  const canonicalSlots = splitMacrosAcrossMeals(
    dailyMacros,
    mealCount,
    { trainingTime: input.trainingTime ?? null },
  )
  const libraryPicks = input.useLibrary
    ? selectLibraryMeals(
        // Pinned meals hold the first slots, so only what is left is the library's to fill.
        canonicalSlots.slice(kept.length).map((slot, i) => ({
          index: kept.length + i,
          timeMinutes: slot.timeMinutes,
          target: { calories: slot.calories, proteinG: slot.proteinG, carbsG: slot.carbsG, fatG: slot.fatG },
        })),
        savedMeals
          // A pinned meal is already in the plan; offering it again is the duplicate this pass
          // exists to avoid, one source earlier.
          .filter(m => !kept.some(k => k.id === m.id))
          .map(m => ({ id: m.id, name: m.name, mealTypeIds: m.mealTypeIds, ingredients: savedMealToIngredients(m) })),
        mealTypes.map(t => ({ id: t.id, timeStartHour: t.timeStartHour, timeEndHour: t.timeEndHour })),
      )
    : []
  const pickBySlot = new Map(libraryPicks.map(p => [p.slotIndex, p]))

  // LA-38 — nothing to generate, so nothing to ask for.
  //
  // This count used to be taken AFTER the model call, and the call ran unconditionally: pin three
  // meals into a three-meal plan, or let the library fill all three, and the route still sent the
  // full generate prompt saying `Meals: exactly 0.` The tokens were the smaller half — the catch
  // below cannot tell that the call was unnecessary, so a plan needing nothing from the model
  // returned 502 whenever the model was down.
  //
  // Kept meals take the first slots so their position is stable across a reroll of the rest.
  const generatedNeeded = Math.max(0, mealCount - kept.length - libraryPicks.length)
  // #5065: the slots the model's meals will fill, in the order the assembly below hands them out.
  // These are the training (or only) day's slots, so the numbers sent are the ones that variant is
  // measured against.
  const askedSlots = canonicalSlots.filter((_, i) => i >= kept.length && !pickBySlot.has(i))

  const askModel = async (): Promise<z.infer<typeof DraftSchema>> => {
    const result = await loggedGenerateObject(
      {
        section: 'meal-plan-generate',
        abortSignal: req.signal,
        userId,
        // `mealCount:dayTypes` is stable across a regenerate with different constraints, so two
        // genuinely different plans fingerprinted alike (Q-471). The kept meals matter most —
        // they change on every partial regenerate.
        fingerprint: {
          mealCount,
          dayTypes: dayTypes.join('/'),
          kept: contentKey(...kept.map(k => k.name)),
          // Without this a plan whose library filled three slots fingerprints identically to one
          // that filled none — the Q-471 shape, one input later.
          library: contentKey(...libraryPicks.map(p => p.meal.name)),
          stores: contentKey(...(input.stores ?? [])),
          excluded: contentKey(...(input.excludedFoods ?? [])),
        },
      },
      (signal, settings) => generateObject({
        ...settings,
        schema: DraftSchema,
        abortSignal: signal,
        prompt: [
          'You are a practical sports nutritionist. Design one day of eating.',
          '',
          `Meals: exactly ${mealCount - kept.length - libraryPicks.length}.`,
          // Same phrasing as the per-meal route's `avoidNames`, which measurably works. The earlier
          // wording ("FIXED — do not repeat") did not: a run came back with the kept meal
          // duplicated in the very next slot.
          // Library picks join the "already there" list for the same reason the pinned ones are on
          // it: the model duplicating a meal the plan already holds is the failure this phrasing
          // was measured to fix, and a library pick is no less already-there than a pin.
          kept.length + libraryPicks.length
            ? `The plan ALREADY contains these meals, which the user eats and which are not yours to change: ${userTextBlock([...kept.map(k => k.name), ...libraryPicks.map(p => p.meal.name)])}. Everything you return must be genuinely DIFFERENT food from those — different protein, different carb, different style.`
            : '',
          input.usualMeals?.length
            ? `Meals they usually eat, for style — match this kind of food where it fits: ${userTextBlock(input.usualMeals)}.`
            : '',
          `Daily targets (already decided — do NOT restate or recalculate them): ${dailyCalories} kcal, ${dailyProtein}g protein, ${dailyCarbs}g carbs, ${dailyFat}g fat.`,
          `Each meal's own targets${input.splitTrainingRest ? ' on a training day' : ''}, in the order to return the meals (already decided — do NOT restate or recalculate them). Each meal should land near its own:`,
          ...askedSlots.map((slot, i) =>
            `- Meal ${i + 1}, at about ${minutesToTime(slot.timeMinutes)}: ${mealTargetsText(slot)}.`),
          input.trainingTime ? `Trains at about ${input.trainingTime}.` : 'No usual training time.',
          input.stores?.length ? `Shops at: ${userTextBlock(input.stores)}. Prefer everyday items from these.` : '',
          allergies.length ? `MUST NOT CONTAIN (allergy): ${userTextBlock(allergies)}. Treat as absolute.` : '',
          avoid.length ? `Avoid (preference): ${userTextBlock(avoid)}.` : '',
          input.excludedFoods?.length ? `Also exclude: ${userTextBlock(input.excludedFoods)}.` : '',
          '',
          USER_TEXT_NOTE,
          '',
          'Rules:',
          '- For each meal, list its ingredients with a weight in grams and standard per-100g values (calories, protein, carbs, fat). The per-100g figures must be honest reference values for the food — never bend them to make the sums work — and do NOT output a meal total. Totals are summed from your ingredients in code.',
          '- DO choose weights that get close to the targets. Portions are fine-tuned in code afterwards, but only within about half to double what you give, so a meal that starts far off stays off.',
          '- Every meal needs a protein source, a carbohydrate source and a fat source, unless its target for that macro is near zero. A meal missing one can never reach that target however the portions are resized. A fattier cut of meat or fish IS that meal\'s fat: put no oil or other added fat on top of it. A lean main still gets its own fat source (oil, butter, nuts, seeds, avocado or cheese).',
          '- Keep meals realistic and repeatable: everyday supermarket ingredients, minimal prep.',
          '- Order meals through the day, earliest first.',
          input.splitTrainingRest
            ? '- In "restDayAdjustment", say in one line what to change on a rest day (typically slightly fewer carbs).'
            : '- Return "" for "restDayAdjustment".',
          '',
          `${PROSE_FIELD_GUARDS}`,
        ].filter(Boolean).join('\n'),
      }))
    return result.object
  }

  let draft: z.infer<typeof DraftSchema>
  if (generatedNeeded === 0) {
    // The call was unconditional because the plan's NAME came out of it. With nothing to generate
    // every meal is in hand and already named, so both fields it supplied are derivable — which is
    // what makes skipping the call possible rather than merely cheaper.
    draft = {
      planName: planNameFromMeals([...kept.map(k => k.name), ...libraryPicks.map(p => p.meal.name)]),
      meals: [],
      restDayAdjustment: input.splitTrainingRest
        ? restDayCarbLine(macrosForDayType(dailyMacros, 'rest').carbShiftG)
        : '',
    }
  } else {
    try {
      draft = await askModel()
    } catch (err) {
      if (isPersonLeaving(err, req.signal)) return personLeftResponse()
      // Every generateText/generateObject call is wrapped and returns a JSON error, never a throw
      // that reaches the client as an opaque 500.
      // #4500. And reported, as every sibling AI route does: this catch only answered, so a plan that
      // failed for a reason retry.ts does not report (a reply the SDK could not read, a billing 429)
      // left nothing in `error_events`.
      reportAiFailure(err, { userId, url: '/api/nutrition/meal-plans/generate' })
      return aiPausedResponse(err) ?? NextResponse.json({ error: 'Could not generate a plan right now. Try again shortly.' }, { status: 502 })
    }
  }

  // The model may return the wrong number of meals however firmly it was asked. Pad or trim rather
  // than failing — a plan with one meal missing is recoverable, a 500 is not.
  //
  // #3749. The model's meals only: kept and library meals are the user's own and keep their numbers.
  // One saved-food read for every generated ingredient, split back per meal.
  const modelMeals = draft.meals.slice(0, generatedNeeded)
  const resolvedAll = await resolveModelIngredients(userId, modelMeals.flatMap(m => m.ingredients))
  let cursor = 0
  const generated = modelMeals.map(m => {
    // #4630: an ingredient the person's allergy, avoid or excluded list rules out is dropped in code.
    const ingredients = withoutRestrictedFoods(
      resolvedAll.ingredients.slice(cursor, cursor + m.ingredients.length),
      foodRestrictions(restrictions, input.excludedFoods),
    )
    cursor += m.ingredients.length
    return { ...m, ingredients }
  })
  while (generated.length < generatedNeeded) {
    generated.push({ name: `Meal ${kept.length + generated.length + 1}`, ingredients: [], notes: '' })
  }
  type PlannedMeal = {
    name: string; ingredients: NutritionIngredient[]; notes: string
    savedMealId?: string | null
    source: 'kept' | 'library' | 'ai'
    matchReason: string | null
  }
  // Slot order, not source order: a library pick belongs at the slot it was matched against, and
  // the model's meals fill the gaps between them in the order it returned them.
  const names: PlannedMeal[] = kept.map(k => ({
    name: k.name, ingredients: k.ingredients, notes: '', savedMealId: k.id,
    source: 'kept' as const, matchReason: null,
  }))
  let nextGenerated = 0
  for (let i = kept.length; i < mealCount; i++) {
    const pick = pickBySlot.get(i)
    if (pick) {
      names.push({
        name: pick.meal.name, ingredients: pick.meal.ingredients, notes: '',
        savedMealId: pick.meal.id, source: 'library', matchReason: pick.matchReason,
      })
      continue
    }
    const g = generated[nextGenerated++] ?? { name: `Meal ${i + 1}`, ingredients: [], notes: '' }
    names.push({
      ...g, source: 'ai',
      // Only say the library was searched when it was — silence and "nothing fitted" are different
      // answers, and BF-11h's swap reads this to decide what to offer.
      matchReason: input.useLibrary ? 'No saved meal fitted this slot.' : null,
    })
  }

  const variants = await Promise.all(dayTypes.map(async dayType => {
    const target = macrosForDayType(dailyMacros, dayType)
    const slots = splitMacrosAcrossMeals(
      target,
      mealCount,
      { trainingTime: dayType === 'rest' ? null : input.trainingTime ?? null },
    )
    return {
      dayType,
      targetCalories: target.calories,
      targetProteinG: target.proteinG,
      targetCarbsG: target.carbsG,
      targetFatG: target.fatG,
      meals: await Promise.all(slots.map(async (slot, i) => {
        // The model states reference values and is told not to make them add up, so the portions
        // are decided here. One ingredient list serves both variants — scaling it per variant is
        // what a person actually does (same meal, more rice on a training day) and is also what
        // stops a split plan from showing a permanent shortfall on whichever variant it was not
        // sized for. Whatever gap survives the clamp is still reported, never reconciled away.
        // Scaling alone cannot reach a target the meal has no source for — a saved recipe the user
        // brought is a finished dish, not a balanced slot. scaleWithTopUp asks for food in that
        // case and keeps whichever version fits better, so it can only help.
        const ingredients = await scaleWithTopUp(
          names[i].ingredients as NutritionIngredient[],
          { calories: slot.calories, proteinG: slot.proteinG, carbsG: slot.carbsG, fatG: slot.fatG },
          {
            userId, mealName: names[i].name, allergies, avoid,
            stores: input.stores, excludedFoods: input.excludedFoods,
            restrictions: foodRestrictions(restrictions, input.excludedFoods),
            abortSignal: req.signal,
          },
        )
        // What the listed food ACTUALLY comes to, summed in code. Reported alongside the target
        // rather than reconciled into it: the plan doc's rule is that drift is surfaced, never
        // auto-corrected, and silently rewriting either number would hide a bad suggestion.
        const actual = ingredients.length > 0 ? sumIngredients(ingredients) : null
        return {
          position: i,
          name: names[i].name,
          savedMealId: names[i].savedMealId ?? null,
          // Where this meal came from, and why. Not decoration: BF-11h's library swap and the
          // existing AI edit both need to know whether a slot was matched or invented.
          source: names[i].source,
          matchReason: names[i].matchReason,
          notes: names[i].notes || null,
          ingredients,
          actual,
          suggestedTime: minutesToTime(slot.timeMinutes),
          timingRole: slot.timingRole,
          targetCalories: slot.calories,
          targetProteinG: slot.proteinG,
          targetCarbsG: slot.carbsG,
          targetFatG: slot.fatG,
        }
      })),
    }
  }))

  return NextResponse.json({
    planName: draft.planName,
    mealsPerDay: mealCount,
    trainingTime: input.trainingTime ?? null,
    stores: input.stores ?? [],
    excludedFoods: input.excludedFoods ?? [],
    restrictionsSnapshot: restrictions.map(r => ({ code: r.code, label: r.label, severity: r.severity })),
    restDayAdjustment: draft.restDayAdjustment,
    targetCalories: dailyCalories,
    targetProteinG: dailyProtein,
    targetCarbsG: dailyCarbs,
    targetFatG: dailyFat,
    // True when the saved macros did not add up to the saved calorie goal and carbs were refitted.
    macrosAdjusted,
    // Pins the server could not honour because there were more of them than slots. Reported rather
    // than silently truncated — a plan that quietly loses a meal the user pinned reads as a bug.
    droppedPins,
    // How many slots the library filled, so the review step can say so without counting.
    libraryMatchCount: libraryPicks.length,
    variants,
    // Surfaced so the review step can render the "must not contain" list beside the ingredients.
    // Capturing restrictions reliably does not make the model's filtering reliable; the user
    // accepting the plan is the check.
    allergies,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
