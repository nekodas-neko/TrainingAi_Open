import { NextResponse } from 'next/server'
import { z } from 'zod'
import { budgetProvenance } from '@trainingai/shared/nutrition/calorie-balance'
import { errorLog } from '@trainingai/shared/logger'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { computeEnergyBalance } from '@/lib/health/energy-balance-service'
import { reconcileDailyMacros, carbsFromRemainder } from '@trainingai/shared/nutrition/goal-recommendation'
import {
  splitMacrosAcrossMeals, minutesToTime, MEAL_COUNT_MIN, MEAL_COUNT_MAX,
} from '@trainingai/shared/nutrition/meal-split'
import type { MealPlanDayType } from '@trainingai/shared/types/nutrition'
import type { MealPlanVariantInput } from '@/lib/data/postgres/slices/meal-plans'
import { invalidBodyResponse, invalidUuidResponse, routeErrorResponse, tooManyRequests } from '@/lib/api/route-errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { macrosForDayType } from '@trainingai/shared/nutrition/rest-day-macros'
import { rateLimit } from '@/lib/rate-limit'
import { reportServerError } from '@/lib/observability'

// Meal counts and a reorder.
const MAX_BODY_BYTES = 32 * 1024

/**
 * Change a saved plan's shape: how many meals it splits into, when training sits, and whether it
 * still runs against the calorie target it was built for.
 *
 * No AI involved. All three of these are pure redistribution through `splitMacrosAcrossMeals` —
 * the same function the generator used — so the answer is deterministic and instant. Meal names
 * carry over by position; slots beyond the old count are named plainly, and the client says so
 * rather than implying new food was invented.
 */

const PatchSchema = z.object({
  mealsPerDay: z.number().int().min(MEAL_COUNT_MIN).max(MEAL_COUNT_MAX).optional(),
  trainingTime: z.string().regex(/^\d{1,2}:\d{2}$/).nullable().optional(),
  /** Re-anchor the plan on the user's current calorie target, which the calibration keeps moving. */
  retarget: z.boolean().optional(),
  /**
   * New meal order, as the OLD positions listed in the order they should now appear.
   * `[2, 0, 1]` means "the third meal now comes first".
   *
   * Reordering belongs here rather than in a route of its own because moving a meal is not a
   * relabel: `splitMacrosAcrossMeals` weights carbs toward the meals bracketing training and fat
   * away from the pre-workout one, so a meal that moves gets a different target and needs the same
   * re-split this route already does.
   */
  order: z.array(z.number().int().min(0).max(MEAL_COUNT_MAX - 1)).max(MEAL_COUNT_MAX).optional(),
}).strict()

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:meal-plans-structure`, 30, 60_000)) return tooManyRequests()
  const { id } = await params
  const badId = invalidUuidResponse(id)
  if (badId) return badId

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = PatchSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  const input = parsed.data

  const repo = await getRepository()
  const plan = await repo.getMealPlan(id, userId)
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const mealsPerDay = input.mealsPerDay ?? plan.mealsPerDay

  // A reorder has to be a permutation of the slots that exist. Anything else would duplicate one
  // meal and silently drop another.
  if (input.order) {
    const expected = [...Array(mealsPerDay).keys()]
    const got = [...input.order].sort((a, b) => a - b)
    if (got.length !== expected.length || got.some((v, i) => v !== expected[i])) {
      return NextResponse.json(
        { error: 'Order must list each existing meal exactly once.' },
        { status: 400 },
      )
    }
  }
  const trainingTime = input.trainingTime !== undefined ? input.trainingTime : plan.trainingTime

  let daily = {
    calories: plan.targetCalories,
    proteinG: plan.targetProteinG,
    carbsG: plan.targetCarbsG,
    fatG: plan.targetFatG,
  }
  if (input.retarget) {
    const tz = session.user?.timezone ?? DEFAULT_TZ
    // A balance that lost a read gives a lower budget that would be written over the plan's target
    // (#4516). Refuse before any write; the names stay in the server log.
    const failedReads = new Set<string>()
    const [balance, targets] = await Promise.all([
      computeEnergyBalance(repo, userId, tz, todayInTz(tz), read => { failedReads.add(read) }),
      repo.getNutritionTargets(userId),
    ])
    if (failedReads.size > 0) {
      errorLog(new Error('plan retarget refused: energy balance lost a read'), 'API /nutrition/meal-plans/[id]/structure', { reads: [...failedReads].sort() })
      reportServerError(new Error(`plan retarget refused: lost ${[...failedReads].sort().join(', ')}`), { userId, url: '/api/nutrition/meal-plans/[id]/structure' })
      return NextResponse.json(
        { error: 'Could not work out your calorie target right now. Try again in a moment.' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    // Same number as the generator: the still-day budget (the user's own target when set). This
    // route never derives a third number.
    const calories = balance.balance ? budgetProvenance(balance.balance).base : null
    if (calories == null) {
      return NextResponse.json(
        { error: 'No calorie budget to update to — add your weight, height, date of birth and sex in Profile.' },
        { status: 400 },
      )
    }
    const proteinG = targets?.proteinG ?? Math.round(calories * 0.3 / 4)
    const fatG = targets?.fatG ?? Math.round(calories * 0.25 / 9)
    // Same reconciliation the generator applies — saved macros need not sum to the calorie goal.
    const reconciled = reconcileDailyMacros(calories, {
      proteinG, fatG, carbsG: targets?.carbsG ?? carbsFromRemainder(calories, proteinG, fatG),
    })
    daily = { calories, ...reconciled }
  }

  // Keep whichever day types the plan already has — changing the split is a rebuild, not a reshape.
  const dayTypes: MealPlanDayType[] = plan.variants.length > 0
    ? plan.variants.map(v => v.dayType)
    : ['all']

  // Names come from the plan's own first variant, by position, so a reshape preserves the food the
  // user accepted. A slot that did not exist before has no name to carry over.
  const existingNames = plan.variants[0]?.meals ?? []

  const variants: MealPlanVariantInput[] = dayTypes.map(dayType => {
    const target = macrosForDayType(daily, dayType)
    const slots = splitMacrosAcrossMeals(
      target,
      mealsPerDay,
      { trainingTime: dayType === 'rest' ? null : trainingTime },
    )
    return {
      dayType,
      targetCalories: target.calories,
      targetProteinG: target.proteinG,
      targetCarbsG: target.carbsG,
      targetFatG: target.fatG,
      meals: slots.map((slot, i) => {
        // With an order, slot i takes whatever was at order[i]; without one, position is identity.
        const from = input.order ? input.order[i] : i
        const carried = existingNames.find(m => m.position === from)
        return {
          position: i,
          name: carried?.name ?? `Meal ${i + 1}`,
          notes: carried?.notes ?? null,
          savedMealId: carried?.savedMealId ?? null,
          mealTypeId: carried?.mealTypeId ?? null,
          // The food survives a reshape; only the numbers move. Portions are NOT rescaled here —
          // the new target is shown against the unchanged ingredients so the user can see what the
          // reshape asked of each meal, same as everywhere else drift is surfaced not hidden.
          ingredients: carried?.ingredients ?? [],
          suggestedTime: minutesToTime(slot.timeMinutes),
          targetCalories: slot.calories,
          targetProteinG: slot.proteinG,
          targetCarbsG: slot.carbsG,
          targetFatG: slot.fatG,
        }
      }),
    }
  })

  // RV-42's ownership refusal is a UserFacingError, which without this mapper reaches Next's
  // default handler as a 500 and lands in error_events.
  let updated
  try {
    updated = await repo.replaceMealPlanStructure(id, userId, {
      mealsPerDay,
      trainingTime,
      targetCalories: daily.calories,
      targetProteinG: daily.proteinG,
      targetCarbsG: daily.carbsG,
      targetFatG: daily.fatG,
      variants,
    })
  } catch (err) {
    return routeErrorResponse(err)
  }
  if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return NextResponse.json({
    plan: updated,
    // The client needs to know which slots are placeholders so it can say so plainly.
    unnamedPositions: variants[0].meals
      .filter(m => !existingNames.some(e => e.position === m.position))
      .map(m => m.position),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
