import { z } from 'zod'
import { dateStrMidnightInTz, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_SUMMARY_DAYS } from '../tool'
import { periodStart, round } from '../group'
import { plausibleSessionActiveMin } from '@trainingai/shared/health/workout-energy'
import { volumeReason, volumeWithholder } from '../body-weight'
import { loggedLift } from './workouts'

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
    'A workout counts in the period it started in; weighted sets count by the day each lift was logged.',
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

    if (!items.length) return { data: { from, to, group, periods: [], page }, rows: 0 }
    // One read of each kind for the whole page, then sorted into its periods.
    const first = items[items.length - 1]
    const lastDay = shiftDateStr(nextPeriod(items[0], group), -1)
    const [isWithheld, logged, muscles, restDays] = await Promise.all([
      volumeWithholder(ctx),
      ctx.repo.getWorkoutSessionsFrom(ctx.userId, dateStrMidnightInTz(first, ctx.tz), dateStrMidnightInTz(shiftDateStr(lastDay, 1), ctx.tz)),
      ctx.repo.getFinishedSetsByMusclePeriod(ctx.userId, first, lastDay, ctx.tz, group),
      ctx.repo.listRestDays(ctx.userId, first, lastDay),
    ])
    const inPeriod = (date: string, start: string) => periodStart(date, group) === start

    const periods = items.map(start => {
      // The same rule as the app's year review: finished workouts, plausible minutes, stored volume.
      const workouts = logged.filter(w => w.completedAt && inPeriod(toAestDay(w.startedAt, ctx.tz), start))
      const exercises = workouts.flatMap(w => w.exercises)
      const withheld = exercises.some(e => isWithheld(loggedLift(e)))
      return {
        period_start: start,
        sessions: workouts.length,
        sets: exercises.reduce((n, e) => n + e.sets.length, 0),
        rest_days_marked: restDays.filter(d => inPeriod(d, start)).length,
        volume_kg: withheld ? null : round(exercises.reduce((n, e) => n + (e.volume ?? 0), 0)),
        training_minutes: Math.round(workouts.reduce(
          (n, w) => n + (plausibleSessionActiveMin(w.startedAt, w.completedAt, w.pausedSec) ?? 0), 0)),
        weighted_sets_by_muscle: Object.fromEntries(
          muscles.filter(m => m.periodStart === start).reduce(
            (by, m) => by.set(m.muscle, round((by.get(m.muscle) ?? 0) + m.sets)), new Map<string, number>())),
      }
    })
    return { data: { from, to, group, periods, page }, rows: periods.length, reasons: volumeReason(ctx) }
  },
})
