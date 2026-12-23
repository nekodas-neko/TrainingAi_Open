import { z } from 'zod'
import { toAestDay } from '@trainingai/shared/date-utils'
import { isBodyweightType } from '@trainingai/shared/1rm'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, ToolInputError, MAX_SUMMARY_DAYS } from '../tool'
import { estimatedMax } from './workouts'
import { volumeReason, volumeWithholder } from '../body-weight'

/** More entries of one lift than anyone logs in a decade. */
const ALL_ENTRIES = 5000

export const liftHistoryTool = defineTool({
  name: 'lift_history',
  area: 'training',
  description: [
    'One lift over time: every session it was done in with its sets and estimated max, and the record.',
    'A workout that was never finished is included here, though workouts and training_summary leave it out.',
    'Without lift, lists the lifts ever logged with their records.',
  ].join(' '),
  input: z.object({
    lift: z.string().trim().min(1).max(120).optional().describe('An exercise name from the list.'),
    ...rangeInput,
    ...pageInput,
  }).strict(),
  async run(ctx, args) {
    const [names, types, records] = await Promise.all([
      ctx.repo.listLoggedExerciseNames(ctx.userId),
      ctx.repo.listExerciseNameTypes(),
      ctx.repo.listPersonalRecordsDated(ctx.userId),
    ])
    const typeOf = (name: string) => types.find(t => t.name === name)?.exerciseType ?? 'weighted'
    const recordOf = (name: string) => {
      const r = records.find(x => x.exerciseName === name)
      return r ? { date: toAestDay(r.achievedAt, ctx.tz), ...estimatedMax(r.estimated1rm, typeOf(name)) } : null
    }
    const reasons = { ...volumeReason(ctx), record: 'no record stored for this lift', estimated_one_rep_max_kg: 'no estimate for this entry, as on a deload', estimated_rep_max_reps: 'no estimate for this entry, as on a deload' }

    if (!args.lift) {
      const lifts = names.map(name => ({ lift: name, type: typeOf(name), record: recordOf(name) }))
      const { items, page } = paginate(lifts, args, 200)
      return { data: { lifts: items, page }, rows: items.length, reasons }
    }

    const asked = args.lift
    const name = names.find(n => n === asked) ?? names.find(n => n.toLowerCase() === asked.toLowerCase())
    if (!name) throw new ToolInputError('No lift of that name has been logged. Call lift_history without lift for the names.')
    const { from, to } = resolveRange(ctx, args, { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const type = typeOf(name)
    const isWithheld = await volumeWithholder(ctx)
    const entries = (await ctx.repo.getExerciseHistoryRows(ctx.userId, name, ALL_ENTRIES))
      .map(row => ({ row, date: toAestDay(row.loggedAt, ctx.tz) }))
      .filter(e => e.date >= from && e.date <= to)
    const { items, page } = paginate(entries, args, 100, 30)
    const history = items.map(({ row, date }) => {
      const sets = row.sets.map(s => ({ weight_kg: s.weightKg, reps: s.reps, rpe: s.rpe ?? null }))
      const heaviest = [...sets].sort((a, b) => isBodyweightType(type)
        ? b.reps - a.reps || b.weight_kg - a.weight_kg
        : b.weight_kg - a.weight_kg || b.reps - a.reps)[0]
      return {
        date,
        workout: row.sessionName,
        deload: row.isEarlyDeload || row.phaseType === 'deload' || row.exerciseDeloaded,
        ...estimatedMax(row.estimated1rm, type),
        volume_kg: isWithheld({ exercise: name, volume: row.volume, sets: row.sets }) ? null : row.volume ?? null,
        best_set: heaviest ? { weight_kg: heaviest.weight_kg, reps: heaviest.reps } : null,
        sets,
      }
    })
    return { data: { lift: name, type, record: recordOf(name), from, to, history, page }, rows: history.length, reasons }
  },
})
