import { z } from 'zod'
import { dateStrMidnightInTz, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_SUMMARY_DAYS } from '../tool'
import { periodStart, round } from '../group'

function nextPeriod(start: string, group: 'week' | 'month'): string {
  // 32 days from the first of a month is always inside the next one.
  return group === 'week' ? shiftDateStr(start, 7) : periodStart(shiftDateStr(start, 32), 'month')
}

export const trainingSummaryTool = defineTool({
  name: 'training_summary',
  area: 'training',
  description: [
    'Strength training totals by week (starting Monday) or month: sessions, sets, volume, minutes and weighted sets per muscle.',
    'Only periods with a logged workout are listed, newest first, and each covers its whole week or month.',
  ].join(' '),
  input: z.object({ group: z.enum(['week', 'month']).optional(), ...rangeInput, ...pageInput }).strict(),
  async run(ctx, args) {
    const group = args.group ?? 'week'
    const { from, to } = resolveRange(ctx, args, { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const sessions = await ctx.repo.getSessionVolumesFrom(ctx.userId, dateStrMidnightInTz(periodStart(from, group), ctx.tz))
    const starts = [...new Set(sessions
      .filter(s => s.completedAt)
      .map(s => toAestDay(s.startedAt, ctx.tz))
      .filter(day => day <= to)
      .map(day => periodStart(day, group)))]
      .sort((a, b) => b.localeCompare(a))
    const { items, page } = paginate(starts, args, 26, 12)

    const periods = []
    for (const start of items) {
      const next = nextPeriod(start, group)
      // The app's own two reads, so a week here is the week its screens show.
      const totals = await ctx.repo.getYearReviewTotals(ctx.userId, dateStrMidnightInTz(start, ctx.tz), dateStrMidnightInTz(next, ctx.tz))
      const muscles = await ctx.repo.getSetsByMuscleInWindow(ctx.userId, start, shiftDateStr(next, -1), ctx.tz)
      const restDays = await ctx.repo.listRestDays(ctx.userId, start, shiftDateStr(next, -1))
      periods.push({
        period_start: start,
        sessions: totals.sessionCount,
        sets: totals.totalSets,
        rest_days_marked: restDays.length,
        volume_kg: round(totals.totalVolumeKg),
        training_minutes: Math.round(totals.totalMinutes),
        weighted_sets_by_muscle: Object.fromEntries(Object.entries(muscles).map(([m, n]) => [m, round(n)])),
      })
    }
    return { data: { from, to, group, periods, page }, rows: periods.length }
  },
})
