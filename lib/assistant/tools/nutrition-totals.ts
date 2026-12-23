import { z } from 'zod'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { countedNutritionByDay, type CountedNutritionDay } from '@/lib/health/counted-nutrition'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_DETAIL_DAYS, MAX_SUMMARY_DAYS, ToolInputError, type ToolContext, type ToolResult } from '../tool'
import { meanRecords } from '../group'
import { calorieGoalKcal } from '../calorie-goal'

const FIELDS = ['calories_kcal', 'protein_g', 'carbs_g', 'fat_g', 'water_ml'] as const

/** The app's counted day, read a month at a time so a long range never asks for everything at once. */
async function counted(ctx: ToolContext, from: string, to: string) {
  const out = new Map<string, CountedNutritionDay>()
  for (let start = from; start <= to; start = shiftDateStr(start, 31)) {
    const end = shiftDateStr(start, 30)
    for (const [date, day] of await countedNutritionByDay(ctx.repo, ctx.userId, start, end < to ? end : to)) out.set(date, day)
  }
  return out
}

async function days(ctx: ToolContext, from: string, to: string) {
  const food = await counted(ctx, from, to)
  const body = await ctx.repo.listBodyMetrics(ctx.userId, from, to)
  const water = new Map(body.flatMap(b => (b.waterMl == null ? [] : [[b.date, b.waterMl] as const])))
  return [...new Set([...food.keys(), ...water.keys()])].sort((a, b) => b.localeCompare(a)).map(date => {
    const f = food.get(date)
    return {
      date,
      calories_kcal: f?.calories ?? null,
      protein_g: f?.proteinG ?? null,
      carbs_g: f?.carbsG ?? null,
      fat_g: f?.fatG ?? null,
      water_ml: water.get(date) ?? null,
    }
  })
}

export const nutritionTotalsTool = defineTool({
  name: 'nutrition_totals',
  area: 'food',
  description: [
    'section "totals" (default): calories, macros and water, by day or as weekly or monthly means of the days logged,',
    'with the current targets. A day not listed had nothing logged: it is unknown, not zero, and a listed day may be',
    'only partly logged. "foods": what was logged on one date, food by food. "supplements": what is taken and on how',
    'many days in the range. Newest first.',
  ].join(' '),
  input: z.object({
    section: z.enum(['totals', 'foods', 'supplements']).optional(),
    date: rangeInput.from.describe('For foods: the day, YYYY-MM-DD. Today when left out.'),
    group: z.enum(['day', 'week', 'month']).optional().describe('For totals. Use week or month for long ranges.'),
    ...rangeInput,
    ...pageInput,
  }).strict(),
  async run(ctx, args): Promise<ToolResult> {
    if (args.section === 'foods') {
      if (args.from !== undefined || args.to !== undefined) {
        throw new ToolInputError('foods answers one day. Give date (YYYY-MM-DD), not from or to; for a range ask for totals.')
      }
      const asked = args.date ?? ctx.today
      const day = resolveRange(ctx, { from: asked, to: asked }, { defaultDays: 1, maxDays: 1 }).from
      const [logs, mealTypes] = await Promise.all([
        ctx.repo.listFoodLogs(ctx.userId, day),
        ctx.repo.listMealTypes(ctx.userId),
      ])
      // Field by field: a food item also carries a photo.
      const foods = logs.map(l => ({
        meal: mealTypes.find(m => m.id === l.mealTypeId)?.name ?? null,
        food: l.foodItem.name,
        brand: l.foodItem.brand ?? null,
        servings: l.quantityMultiplier,
        serving_size_g: l.foodItem.servingSizeG,
        estimated_calories_kcal: l.calories,
        estimated_protein_g: l.proteinG,
        estimated_carbs_g: l.carbsG,
        estimated_fat_g: l.fatG,
      }))
      const { items, page } = paginate(foods, args, 200, 100)
      return { data: { date: day, foods: items, page }, rows: items.length, reasons: { meal: 'meal no longer exists', brand: 'no brand stored' } }
    }

    if (args.section === 'supplements') {
      const { from, to } = resolveRange(ctx, args, { defaultDays: 90, maxDays: MAX_SUMMARY_DAYS })
      const [list, taken] = await Promise.all([
        ctx.repo.listSupplements(ctx.userId, ctx.today),
        ctx.repo.listSupplementDaysTakenInRange(ctx.userId, from, to),
      ])
      const supplements = list.map(s => {
        const logged = taken.filter(t => t.supplementId === s.id).map(t => t.logDate).sort()
        return {
          name: s.name,
          dose: s.dose,
          active: s.active,
          started_date: s.startedOn ?? null,
          stopped_date: s.stoppedOn ?? null,
          days_taken_in_range: logged.length,
          last_taken_in_range: logged.at(-1) ?? null,
        }
      })
      const { items, page } = paginate(supplements, args, 100)
      return {
        data: { from, to, supplements: items, page },
        rows: items.length,
        reasons: { stopped_date: 'not stopped', last_taken_in_range: 'not logged in this range' },
      }
    }

    const group = args.group ?? 'day'
    const { from, to } = resolveRange(ctx, args, group === 'day'
      ? { defaultDays: 30, maxDays: MAX_DETAIL_DAYS }
      : { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const daily = await days(ctx, from, to)
    const records = group === 'day' ? daily : meanRecords(daily, group, FIELDS)
    const { items, page } = paginate(records, args, 200, 100)
    const [targets, goals] = await Promise.all([ctx.repo.getNutritionTargets(ctx.userId), ctx.repo.getUserGoals(ctx.userId)])
    const calories = calorieGoalKcal(targets, goals)
    return {
      data: {
        from, to, group, records: items, page,
        current_targets: targets || calories !== null
          ? {
            calories_kcal: calories, protein_g: targets?.proteinG ?? null,
            carbs_g: targets?.carbsG ?? null, fat_g: targets?.fatG ?? null, fiber_g: targets?.fiberG ?? null,
          }
          : null,
      },
      rows: items.length,
      reasons: { current_targets: 'no targets set' },
    }
  },
})
