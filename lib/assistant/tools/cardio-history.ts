import { z } from 'zod'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_SUMMARY_DAYS, type ToolResult } from '../tool'
import { byPeriod, mean } from '../group'
import { NEEDS_BODY_REASON } from '../body-weight'

export const cardioHistoryTool = defineTool({
  name: 'cardio_history',
  area: 'cardio',
  description: [
    'section "activities" (default): runs, walks, rides and other logged activities.',
    '"steps": daily step totals, or weekly or monthly. "fitness_tests": fitness tests with estimated VO2 max.',
    'Calories and VO2 max are estimates. No routes or places are given. Newest first.',
  ].join(' '),
  input: z.object({
    section: z.enum(['activities', 'steps', 'fitness_tests']).optional(),
    group: z.enum(['day', 'week', 'month']).optional().describe('For steps.'),
    ...rangeInput,
    ...pageInput,
  }).strict(),
  async run(ctx, args): Promise<ToolResult> {
    const { from, to } = resolveRange(ctx, args, { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const newestFirst = <T extends { date: string }>(rows: T[]) => [...rows].sort((a, b) => b.date.localeCompare(a.date))

    if (args.section === 'steps') {
      const group = args.group ?? 'day'
      const days = newestFirst(await ctx.repo.listStepTotals(ctx.userId, from, to))
      const records: Record<string, unknown>[] = group === 'day'
        ? days
        : byPeriod(days, d => d.date, group).map(([start, rows]) => ({
          period_start: start,
          days_recorded: rows.length,
          mean_steps_per_recorded_day: mean(rows.map(r => r.steps), 0),
          total_steps: rows.reduce((sum, r) => sum + r.steps, 0),
        }))
      const { items, page } = paginate(records, args, 400, 100)
      return { data: { from, to, group, records: items, page }, rows: items.length }
    }

    if (args.section === 'fitness_tests') {
      const tests = newestFirst(await ctx.repo.listFitnessTests(ctx.userId, from, to)).map(t => ({
        date: t.date,
        test: t.testType,
        duration_seconds: t.durationSec ?? null,
        distance_m: t.distanceM ?? null,
        avg_heart_rate_bpm: t.avgHr ?? null,
        max_heart_rate_bpm: t.maxHr ?? null,
        resting_heart_rate_bpm: t.restingHr ?? null,
        heart_rate_drop_1_min_bpm: t.hrr1Bpm ?? null,
        // The Burr 2011 walk-test estimate takes body weight; the other two equations do not.
        estimated_vo2max_ml_per_kg_min: !ctx.areas.has('body') && t.method === 'burr_2011' ? null : t.vo2maxEst ?? null,
        method: t.method ?? null,
        note: t.notes ?? null,
      }))
      const { items, page } = paginate(tests, args, 100)
      return {
        data: { from, to, tests: items, page },
        rows: items.length,
        reasons: ctx.areas.has('body') ? {} : { estimated_vo2max_ml_per_kg_min: NEEDS_BODY_REASON },
      }
    }

    // Picked field by field: a log also carries a title, a route and an elevation profile, any of
    // which can say where the person was.
    const activities = newestFirst(await ctx.repo.listActivityLogs(ctx.userId, from, to)).map(a => ({
      date: a.date,
      activity: a.activityType,
      start_time: a.startTime ?? null,
      duration_minutes: a.durationMin ?? null,
      distance_km: a.distanceKm ?? null,
      pace_seconds_per_km: a.avgPaceSecPerKm ?? null,
      avg_heart_rate_bpm: a.avgHr ?? null,
      max_heart_rate_bpm: a.maxHr ?? null,
      steps: a.steps ?? null,
      cadence_steps_per_minute: a.cadenceSpm ?? null,
      elevation_gain_m: a.elevationGainM ?? null,
      elevation_loss_m: a.elevationLossM ?? null,
      // Often worked out from body weight, and a stored row does not say which were.
      estimated_calories_kcal: ctx.areas.has('body') ? a.caloriesBurned ?? null : null,
      splits: (a.splits ?? []).map(s => ({ km: s.km, pace_seconds_per_km: s.paceSec })),
      best_efforts_seconds: a.bestEfforts ?? {},
      note: a.notes ?? null,
      imported_from: a.externalSource ?? null,
    }))
    const { items, page } = paginate(activities, args, 100, 30)
    return {
      data: { from, to, activities: items, page },
      rows: items.length,
      reasons: {
        imported_from: 'logged in the app',
        ...(ctx.areas.has('body') ? {} : { estimated_calories_kcal: NEEDS_BODY_REASON }),
      },
    }
  },
})
