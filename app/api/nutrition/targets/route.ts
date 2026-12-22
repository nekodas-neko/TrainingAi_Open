import { NextResponse } from 'next/server'
import { OWN_TARGET_GOAL_TYPE } from '@trainingai/shared/nutrition/calorie-budget'
import { z } from 'zod'
import { goalBoundSchema, wholeCalorieTarget } from '@trainingai/shared/validation/goal-bounds'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { dailyKcalToGoal } from '@trainingai/shared/nutrition/calorie-balance'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse, tooManyRequests } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'

// Four macro numbers and a calorie total.
const MAX_BODY_BYTES = 8 * 1024

const TargetsSchema = z.object({
  calories: goalBoundSchema('calories').optional().nullable(),
  proteinG: goalBoundSchema('proteinG').optional().nullable(),
  carbsG:   goalBoundSchema('carbsG').optional().nullable(),
  fatG:     goalBoundSchema('fatG').optional().nullable(),
  fiberG:   goalBoundSchema('fiberG').optional().nullable(),
}).strict()

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const repo = await getRepository()
  const targets = await repo.getNutritionTargets(userId)
  return NextResponse.json(targets ?? {}, { headers: { "Cache-Control": "private, no-store" } })
}

export async function PUT(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:nutrition-targets`, 30, 60_000)) return tooManyRequests()
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = TargetsSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  // `null` clears a column and an absent key leaves it (#4317); both reach the upsert as sent.
  // #3670 ②: whole kcal, as the current app's form sends, so the mirror below matches the row.
  const calories = wholeCalorieTarget(parsed.data.calories)
  const repo = await getRepository()
  const targets = await repo.upsertNutritionTargets(userId, {
    calories,
    proteinG: parsed.data.proteinG,
    carbsG:   parsed.data.carbsG,
    fatG:     parsed.data.fatG,
    fiberG:   parsed.data.fiberG,
  })
  // Mirror into the denormalised `users.calorie_goal` the Health tab and Home tiles read — see
  // the matching note in /api/user/goals. Without this the two surfaces drift apart silently.
  // Converted back to the user's chosen daily/weekly unit so mirroring never flips their
  // display preference, and never writes a daily number into a weekly-typed field.
  // #4317: clearing the calories clears the mirror too. Left behind, `users.calorie_goal` would
  // stand in as the target (`targets?.calories ?? userGoals.calorieGoal`) and the cleared number
  // would come straight back. With neither set, the budget falls back to the computed one.
  if (calories !== undefined) {
    const { calorieGoalType } = await repo.getUserGoals(userId)
    // Issue 2622. When `calorie_goal` holds the user's OWN target it is not a mirror of this row, and
    // overwriting it here would change the budget on every surface as a side effect of a macro edit.
    if (calorieGoalType !== OWN_TARGET_GOAL_TYPE) {
      await repo.updateUserGoals(userId, {
        calorieGoal: calories === null ? null : dailyKcalToGoal(calories, calorieGoalType),
      })
    }
  }
  return NextResponse.json(targets)
}

export const GET = withNoStore(getHandler)
