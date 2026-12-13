import { z } from 'zod'
import { generateObject } from 'ai'
import { loggedGenerateObject, contentKey } from '@/lib/ai/instrument'
import { reportAiFailure } from '@/lib/ai/retry'
import { isPersonLeaving } from '@/lib/ai/person-left'
import { scaleIngredientsToTargets } from '@trainingai/shared/nutrition/meal-split'
import { sumIngredients } from '@trainingai/shared/nutrition/scan-totals'
import {
  mealFit, fitDistance, TOP_UP_MIN_IMPROVEMENT, type MacroTotals,
} from '@trainingai/shared/nutrition/meal-macro-fit'
import type { NutritionIngredient } from '@trainingai/shared/types/nutrition'
import { ModelIngredientSchema } from '@trainingai/shared/nutrition/ingredient-schema'
import { planStapleTopUp } from '@trainingai/shared/nutrition/food-reference/staples'
import { withoutRestrictedFoods, type FoodRestriction } from '@trainingai/shared/nutrition/restricted-foods'
import { userTextBlock, USER_TEXT_NOTE } from '@trainingai/shared/ai/untrusted-text'
import { resolveModelIngredients } from '@/lib/nutrition/ingredient-densities'

/**
 * Adding food to a meal that cannot reach its target by being resized.
 *
 * The portion scaler only ever *resizes what is already there*. That is right for a meal the model
 * designed for the slot, and wrong for a meal the user brought: a saved recipe is a finished dish,
 * not a balanced slot.
 *
 * **The mechanism is worse than a clamp limit, and it was measured rather than assumed.** Take the
 * owner's own meal — a protein ice cream of milk and whey — into a carb-heavy slot. Full cream milk
 * is 31 kcal of fat against 18 of carbohydrate per 100 g, and its protein share is 22%, under
 * `PROTEIN_SHARE_THRESHOLD` — so the scaler files it under **fat**. Whey is protein. Nothing in the
 * meal is a carb source, the carb group is *empty*, and no scale factor of any size moves
 * carbohydrate at all. Doubling the carb target changes the result by nothing.
 *
 * So **widening the clamp would not have helped even slightly** — a tempting fix aimed at the wrong
 * mechanism. (It is also what stops a plan prescribing 400 g of feta, so it stays.) The gap is a
 * missing *food*, and the only answer is to add one.
 *
 * **Arithmetic first, then the model (#3749).** With a few staples whose numbers come from the
 * bundled USDA table, closing a protein, carb or fat gap is a division, and `planStapleTopUp` does
 * it with no model call. A filler list cannot know what the meal is, and adding rice to an ice
 * cream is worse than the gap, so a staple is used only when it matches the meal's style (sweet or
 * savoury, read from the ingredients the table recognises) and no recorded allergy, avoid or
 * excluded food rules it out. When no staple can close the gap the model is asked, as before: it
 * holds the context a list cannot, and its additions take code's numbers wherever it knows them.
 *
 * Bounded so it can only help:
 *  - runs at most once per meal, and only when a macro is genuinely SHORT (never when overshooting —
 *    that is the scaler's job and adding food would make it worse);
 *  - asks for at most 3 additions;
 *  - re-scales the combined list through the same scaler, so the additions are portioned, not
 *    bolted on at whatever weight the model guessed;
 *  - and **keeps the addition only if it improves the fit meaningfully** (`TOP_UP_MIN_IMPROVEMENT`),
 *    so a bad suggestion can never leave the meal worse — nor clutter it for a rounding error. If
 *    the call fails, the meal keeps its honest gap.
 */

const MAX_TOP_UP_INGREDIENTS = 3

// #4523. A plan tops several meals up inside one request, and a failure that is not retried (a 4xx, a
// billing refusal) would write one `error_events` row per meal for what is one event. The request's
// own signal stands for the request: the first failure under it is reported, the rest are not. A call
// with no signal cannot be told apart, so it is reported as before.
const reportedForRequest = new WeakSet<AbortSignal>()

/** Exported for the Gemini schema check (#4056). */
export const TopUpSchema = z.object({
  ingredients: z.array(ModelIngredientSchema).max(MAX_TOP_UP_INGREDIENTS),
})

export interface TopUpContext {
  userId: string
  mealName: string
  allergies: string[]
  avoid: string[]
  stores?: string[]
  excludedFoods?: string[]
  /** The recorded restrictions with severity and the allergy catalogue's synonyms; built from the labels above when absent. */
  restrictions?: FoodRestriction[]
  /**
   * #4466. The signal of the request the top-up is part of. Its result goes back in that one
   * response and is saved nowhere, so when the person leaves the top-up call stops too.
   */
  abortSignal?: AbortSignal
}

type Targets = { proteinG: number; carbsG: number; fatG: number }

/** Which macros the meal is short of, worst first, as prompt-ready text. */
function shortfalls(actual: MacroTotals, target: MacroTotals & { calories: number }): string[] {
  const fit = mealFit(actual, target)
  return ([
    ['protein', fit.protein],
    ['carbohydrate', fit.carbs],
    ['fat', fit.fat],
  ] as const)
    .filter(([, f]) => f.status === 'under')
    .sort((a, b) => a[1].ratio - b[1].ratio)
    .map(([label, f]) => `${Math.round(-f.delta)}g more ${label}`)
}

/**
 * Scale a meal to its targets, adding food first if scaling alone cannot get there.
 *
 * Always returns a usable ingredient list — the plainly-scaled one when no top-up is needed, is
 * possible, or turns out to be an improvement.
 */
export async function scaleWithTopUp(
  ingredients: NutritionIngredient[],
  targets: Targets & { calories: number },
  ctx: TopUpContext,
): Promise<NutritionIngredient[]> {
  const scaled = scaleIngredientsToTargets(ingredients, targets) as NutritionIngredient[]
  if (scaled.length === 0) return scaled

  const actual = sumIngredients(scaled)
  const missing = shortfalls(actual, targets)
  if (missing.length === 0) return scaled

  const restrictions: FoodRestriction[] = ctx.restrictions ?? [
    ...ctx.allergies.map(label => ({ severity: 'allergy' as const, label })),
    ...ctx.avoid.map(label => ({ severity: 'avoid' as const, label })),
    ...(ctx.excludedFoods ?? []).map(label => ({ severity: 'excluded' as const, label })),
  ]
  const byArithmetic = planStapleTopUp({
    ingredients,
    targets,
    restrictions: restrictions.flatMap(r => [r.label, ...(r.synonyms ?? [])]),
  })
  if (byArithmetic) return byArithmetic

  let extra: NutritionIngredient[]
  try {
    const result = await loggedGenerateObject(
      {
        section: 'meal-plan-top-up',
        userId: ctx.userId,
        abortSignal: ctx.abortSignal,
        // Every meal in a plan tops up against a similar rounded calorie figure, so the target
        // alone made each plan's several top-ups read as one call repeated (Q-471). The meal and
        // what it is short of are what distinguish them.
        fingerprint: {
          kcal: Math.round(targets.calories),
          meal: contentKey(ctx.mealName),
          missing: contentKey(...missing),
        },
      },
      (signal, settings) => generateObject({
        ...settings,
        schema: TopUpSchema,
        abortSignal: signal,
        prompt: [
          'You are a practical sports nutritionist. A meal is short of its targets and cannot get there by serving more of what it already contains.',
          '',
          `The meal: ${userTextBlock([ctx.mealName])}`,
          `It currently contains: ${userTextBlock(scaled.map(i => `${i.name} ${Math.round(i.weightG)}g`))}`,
          `It needs roughly: ${missing.join(', ')}.`,
          '',
          ctx.stores?.length ? `Shops at: ${userTextBlock(ctx.stores)}.` : '',
          ctx.allergies.length ? `MUST NOT CONTAIN (allergy): ${userTextBlock(ctx.allergies)}. Treat as absolute.` : '',
          ctx.avoid.length ? `Avoid (preference): ${userTextBlock(ctx.avoid)}.` : '',
          ctx.excludedFoods?.length ? `Also exclude: ${userTextBlock(ctx.excludedFoods)}.` : '',
          '',
          USER_TEXT_NOTE,
          '',
          'Rules:',
          `- Suggest at most ${MAX_TOP_UP_INGREDIENTS} ADDITIONAL ingredients. Do not repeat or restate anything already in the meal.`,
          '- They must genuinely belong with this meal. Something that would be strange to eat alongside it is worse than leaving the meal short.',
          '- Give a weight in grams and honest per-100g reference values. Never bend the reference values to hit a number — the portions are fine-tuned in code afterwards.',
          '- Prefer one or two everyday items over three obscure ones.',
        ].filter(Boolean).join('\n'),
      }))
    // #4630: the prompt asks the model to respect these; this makes sure of it.
    extra = withoutRestrictedFoods(
      (await resolveModelIngredients(ctx.userId, result.object.ingredients)).ingredients,
      restrictions,
    )
  } catch (err) {
    // The gap stands and is displayed, exactly as before this existed. The failure is still reported
    // (#4500): a reply the SDK could not read or a billing refusal is not one `retry.ts` reports, and
    // the fallback below hid it from `error_events`. A person who left is not a failure.
    if (!isPersonLeaving(err, ctx.abortSignal) && !(ctx.abortSignal && reportedForRequest.has(ctx.abortSignal))) {
      if (ctx.abortSignal) reportedForRequest.add(ctx.abortSignal)
      reportAiFailure(err, { userId: ctx.userId, url: 'meal-top-up' })
    }
    return scaled
  }

  if (extra.length === 0) return scaled

  const merged = scaleIngredientsToTargets([...ingredients, ...extra], targets) as NutritionIngredient[]
  // The decisive guard: a top-up has to improve the fit MEANINGFULLY or it is discarded. Not "at
  // all" — measured, 40 g of celery in a protein ice cream improves the fit by 0.4%, and a bare
  // better-or-not comparison would happily keep it. Fewer ingredients is a better meal.
  const before = fitDistance(actual, targets)
  const after = fitDistance(sumIngredients(merged), targets)
  return after < before * (1 - TOP_UP_MIN_IMPROVEMENT) ? merged : scaled
}
