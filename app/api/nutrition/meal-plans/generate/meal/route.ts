import { NextResponse } from 'next/server'
import { z } from 'zod'
import { generateObject } from 'ai'
import { userTextBlock, sanitiseUserText, USER_TEXT_NOTE } from '@trainingai/shared/ai/untrusted-text'
import { withoutRestrictedFoods, foodRestrictions } from '@trainingai/shared/nutrition/restricted-foods'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { loggedGenerateObject, contentKey } from '@/lib/ai/instrument'
import { reportAiFailure } from '@/lib/ai/retry'
import { aiPausedResponse } from '@/lib/ai/provider-paused'
import { isPersonLeaving, personLeftResponse } from '@/lib/ai/person-left'
import { rateLimit } from '@/lib/rate-limit'
import { scaleWithTopUp } from '@/lib/nutrition/meal-top-up'
import { planMealTotals } from '@trainingai/shared/nutrition/food-source'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse } from '@/lib/api/route-errors'
import { PROSE_FIELD_GUARDS } from '@/lib/ai/prompt-guards'
import { MealSchema } from '@trainingai/shared/nutrition/model-output-schemas'
import { resolveModelIngredients } from '@/lib/nutrition/ingredient-densities'
import { mealTargetsText } from '@/lib/nutrition/meal-targets-text'
import { keepHeldSavedFoods } from '@trainingai/shared/nutrition/food-reference/resolve'

// Same shape as the plan route plus one meal's ingredients. 256 KB is generous.
const MAX_BODY_BYTES = 256 * 1024

/**
 * Regenerate ONE meal against a target the caller already holds.
 *
 * The whole-plan route rerolls every meal, so disliking one suggestion cost the other two as well.
 * This route changes nothing else: the targets come in from the split the plan was built with and
 * are echoed back untouched, so a swap can never move the day's totals.
 *
 * Same division of labour as its sibling — the model picks food and states per-100g reference
 * values; every total is summed in code by `planMealTotals`.
 */

// Higher than the whole-plan limit: one meal is a fraction of the cost, and rerolling two or three
// meals in a row is the normal way this gets used rather than abuse.
const RATE_LIMIT_PER_HOUR = 40

const IngredientInputSchema = z.object({
  name: z.string().max(200),
  weightG: z.number().min(0).max(5000),
  caloriesPer100g: z.number().min(0).max(1000),
  proteinPer100g: z.number().min(0).max(100),
  carbsPer100g: z.number().min(0).max(100),
  fatPer100g: z.number().min(0).max(100),
  // #3749. A plan this route or its sibling returned marks unmatched ingredients, and the edit sheet
  // sends a meal's ingredients back as it holds them. Accepted so that round trip is not a 400;
  // never read.
  estimated: z.boolean().optional(),
  // #5276. The figures are the person's own saved food's; `keepHeldSavedFoods` puts them back.
  statedEnergy: z.boolean().optional(),
}).strict()

const RequestSchema = z.object({
  targetCalories: z.number().min(0).max(10000),
  targetProteinG: z.number().min(0).max(1000),
  targetCarbsG: z.number().min(0).max(1000),
  targetFatG: z.number().min(0).max(1000),
  timingRole: z.enum(['pre_workout', 'post_workout']).nullable().optional(),
  suggestedTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  stores: z.array(z.string().max(60)).max(20).optional(),
  excludedFoods: z.array(z.string().max(80)).max(200).optional(),
  /** Meals already in the plan — including the one being replaced — so the reroll differs. */
  avoidNames: z.array(z.string().max(200)).max(12).optional(),
  /**
   * A plain-language change to make to `currentMeal` — "make this vegetarian", "swap the quinoa
   * for rice". With it this route rewrites rather than regenerates, which is a different job: the
   * point is to keep everything the instruction does not touch.
   */
  instruction: z.string().trim().min(1).max(200).optional(),
  currentMeal: z.object({
    name: z.string().max(200),
    ingredients: z.array(IngredientInputSchema).max(30),
  }).strict().optional(),
}).strict()

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!rateLimit(`${userId}:meal-plan-generate-meal`, RATE_LIMIT_PER_HOUR, 3_600_000)) {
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

  // Restrictions are read from the database, never taken from the request. A client that omitted
  // them would silently get a plan built without an allergy the user has recorded.
  const repo = await getRepository()
  const restrictions = await repo.listUserDietaryRestrictions(userId)
  const allergies = restrictions.filter(r => r.severity === 'allergy').map(r => r.label)
  const avoid = restrictions.filter(r => r.severity === 'avoid').map(r => r.label)

  // A rewrite needs both halves: an instruction with nothing to apply it to is a fresh generation
  // wearing the wrong prompt.
  const rewriting = !!input.instruction && !!input.currentMeal

  const timingLine = input.timingRole === 'pre_workout'
    ? 'This meal is eaten shortly BEFORE training — keep fat low so it sits light.'
    : input.timingRole === 'post_workout'
      ? 'This meal is eaten shortly AFTER training.'
      : ''

  let meal: z.infer<typeof MealSchema>
  try {
    const result = await loggedGenerateObject(
      {
        section: rewriting ? 'meal-plan-edit-meal' : 'meal-plan-generate-meal',
        abortSignal: req.signal,
        userId,
        // A rounded calorie target alone made every deliberate reroll look like a double trip
        // (Q-471) — it is the same for every slot in a plan and does not change when the user
        // rerolls. What actually differs is `avoidNames`, which carries the meal being replaced
        // (see the schema), and for a rewrite the instruction and the meal it applies to.
        fingerprint: {
          kcal: Math.round(input.targetCalories),
          avoid: contentKey(...(input.avoidNames ?? [])),
          instruction: contentKey(input.instruction),
          meal: contentKey(input.currentMeal?.name),
        },
      },
      (signal, settings) => generateObject({
        ...settings,
        schema: MealSchema,
        abortSignal: signal,
        prompt: [
          rewriting
            ? 'You are a practical sports nutritionist. REWRITE the meal below, following the change the user asked for and keeping everything else about it as close as you can.'
            : 'You are a practical sports nutritionist. Design ONE meal.',
          '',
          rewriting ? '' : '',
          rewriting ? `Current meal: ${userTextBlock([input.currentMeal!.name])}` : '',
          rewriting
            ? `Its ingredients: ${userTextBlock(input.currentMeal!.ingredients.map(i => `${i.name} ${Math.round(i.weightG)}g`))}`
            : '',
          // The rewrite instruction is the one field the model is MEANT to act on, so it is not
          // fenced as data — that would be asking it to ignore the request it was sent to serve.
          // It still loses its newlines: a line of its own is what turns a preference into a block
          // that reads like the prompt's own rules.
          rewriting ? `The change to make: ${sanitiseUserText(input.instruction ?? '')}` : '',
          rewriting ? 'Keep the rest of the meal recognisably the same — this is an edit, not a new suggestion.' : '',
          `It should land near ${mealTargetsText({
            calories: Math.round(input.targetCalories), proteinG: Math.round(input.targetProteinG),
            carbsG: Math.round(input.targetCarbsG), fatG: Math.round(input.targetFatG),
          })}.`,
          input.suggestedTime ? `Eaten at about ${input.suggestedTime}.` : '',
          timingLine,
          input.stores?.length ? `Shops at: ${userTextBlock(input.stores)}. Prefer everyday items from these.` : '',
          allergies.length ? `MUST NOT CONTAIN (allergy): ${userTextBlock(allergies)}. Treat as absolute.` : '',
          avoid.length ? `Avoid (preference): ${userTextBlock(avoid)}.` : '',
          input.excludedFoods?.length ? `Also exclude: ${userTextBlock(input.excludedFoods)}.` : '',
          // Deliberately suppressed when rewriting: "be different from the plan" fights an
          // instruction whose whole point is to keep this meal and change one thing about it.
          !rewriting && input.avoidNames?.length
            ? `Suggest something genuinely DIFFERENT from these, which are already in the plan: ${userTextBlock(input.avoidNames)}.`
            : '',
          '',
          USER_TEXT_NOTE,
          '',
          'Rules:',
          '- List the ingredients with a weight in grams and standard per-100g values (calories, protein, carbs, fat). The per-100g figures must be honest reference values for the food — never bend them to hit the numbers above — and do NOT output a meal total. Totals are summed from your ingredients in code.',
          '- DO choose weights that get close to the targets. Portions are fine-tuned in code afterwards, but only within about half to double what you give, so a meal that starts far off stays off.',
          '- Include a protein source, a carbohydrate source and a fat source (oil, butter, nuts, seeds, avocado, cheese, or a fattier cut of protein), unless the target for that macro is near zero. A meal missing one can never reach that target however the portions are resized.',
          '- Keep it realistic and repeatable: everyday supermarket ingredients, minimal prep.',
          '',
          `${PROSE_FIELD_GUARDS}`,
        ].filter(Boolean).join('\n'),
      }))
    meal = result.object
  } catch (err) {
    if (isPersonLeaving(err, req.signal)) return personLeftResponse()
    // #4500. Reported, as every sibling AI route does: this catch only answered, so a failure retry.ts
    // does not report (a reply the SDK could not read, a billing 429) left nothing in `error_events`.
    reportAiFailure(err, { userId, url: '/api/nutrition/meal-plans/generate/meal' })
    return aiPausedResponse(err) ?? NextResponse.json({
      // PS-37: the else branch said "Could not rewrite that meal" on a FRESH generation, which is
      // the one thing the user did not ask for. The rewriting branch was always correct.
      error: rewriting
        ? 'Could not apply that change right now. Try again shortly.'
        : 'Could not suggest a meal right now. Try again shortly.',
    }, { status: 502 })
  }

  // Same portion scaling the whole-plan route applies, so a reroll lands on the target instead of
  // arriving with the drift its predecessor had — plus a top-up when scaling alone cannot reach it,
  // which is the common case for a rewrite that swapped a dense ingredient for a lighter one.
  // #3749. Code's per-100 g numbers wherever it knows the food, before portioning on them.
  const resolved = await resolveModelIngredients(userId, meal.ingredients)
  const settled = rewriting ? keepHeldSavedFoods(resolved.ingredients, input.currentMeal!.ingredients) : resolved.ingredients
  const ingredients = await scaleWithTopUp(
    // #4630: an ingredient the allergy, avoid or excluded list rules out is dropped in code.
    withoutRestrictedFoods(settled, foodRestrictions(restrictions, input.excludedFoods)),
    {
      calories: input.targetCalories,
      proteinG: input.targetProteinG, carbsG: input.targetCarbsG, fatG: input.targetFatG,
    },
    { userId, mealName: meal.name, allergies, avoid, stores: input.stores, excludedFoods: input.excludedFoods, restrictions: foodRestrictions(restrictions, input.excludedFoods), abortSignal: req.signal },
  )

  return NextResponse.json({
    name: meal.name,
    notes: meal.notes || null,
    ingredients,
    actual: ingredients.length > 0 ? planMealTotals(ingredients) : null,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
