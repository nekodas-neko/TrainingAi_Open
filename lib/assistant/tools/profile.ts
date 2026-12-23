import { z } from 'zod'
import { ageFromDob } from '@trainingai/shared/date-utils'
import { defineTool } from '../tool'
import { calorieGoalKcal } from '../calorie-goal'

export const profileTool = defineTool({
  name: 'profile',
  area: null,
  description: 'Who the history belongs to: age, sex, time zone, units, and the height and goals in the areas this key reads.',
  input: z.object({}).strict(),
  async run(ctx) {
    const { user, areas } = ctx
    const goals = await ctx.repo.getUserGoals(ctx.userId)
    const data: Record<string, unknown> = {
      today: ctx.today,
      time_zone: ctx.tz,
      age_years: ageFromDob(user.dateOfBirth, new Date()),
      sex: user.sex,
      units: 'metric: kg, cm, km, kcal, ml',
      areas_this_key_reads: [...areas],
    }
    if (areas.has('body')) {
      Object.assign(data, {
        height_cm: user.heightCm,
        goal_weight_kg: goals.targetWeightKg,
        goal_body_fat_pct: goals.targetBfPct,
      })
    }
    if (areas.has('training')) Object.assign(data, { training_goal: user.fitnessGoal, activity_level: user.activityLevel })
    if (areas.has('cardio')) Object.assign(data, { goal_steps: goals.stepsGoal, goal_steps_per: goals.stepsGoalType })
    if (areas.has('sleep_recovery')) data.goal_sleep_hours = goals.sleepGoalHours
    if (areas.has('food')) {
      Object.assign(data, {
        goal_calories_kcal: calorieGoalKcal(await ctx.repo.getNutritionTargets(ctx.userId), goals),
        goal_calories_kind: goals.calorieGoalType,
        goal_water_ml: goals.waterGoalMl,
        goal_water_per: goals.waterGoalType,
      })
    }
    return { data, rows: 1 }
  },
})
