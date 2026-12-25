import { z } from 'zod'
import { toAestDay } from '@trainingai/shared/date-utils'
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program'
import { withoutTrainerName } from '@/lib/data/postgres/slices/style-copy-name'
import { defineTool, pageInput, paginate } from '../tool'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export const programsTool = defineTool({
  name: 'programs',
  area: 'training',
  description: 'Training programs: the current one first, then past ones, with their sessions, exercises, set schemes and schedule. These are plans, not what was lifted.',
  input: z.object({ current_only: z.boolean().optional(), ...pageInput }).strict(),
  async run(ctx, args) {
    const [all, styles] = await Promise.all([
      ctx.repo.listPrograms(ctx.userId),
      ctx.repo.listProgressionStyles(ctx.userId),
    ])
    const activeId = resolveActiveProgram(all)?.id
    const ordered = all
      .filter(p => !args.current_only || p.id === activeId)
      .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId) || b.createdAt.getTime() - a.createdAt.getTime())
    const { items, page } = paginate(ordered, args, 10, 3)

    const programs = []
    for (const p of items) {
      const targets = await ctx.repo.listVolumeTargets(ctx.userId, p.id)
      programs.push({
        name: p.name,
        current: p.id === activeId,
        created_date: toAestDay(p.createdAt, ctx.tz),
        started_date: p.startedAt?.slice(0, 10) ?? null,
        training_goal: p.trainingGoal,
        total_weeks: p.totalWeeks ?? null,
        sessions: p.sessions.map(session => ({
          name: session.name,
          time_budget_minutes: session.timeBudgetMinutes,
          exercises: session.exercises.map(e => {
            const style = styles.find(x => x.id === e.styleId)
            return {
              exercise: e.exerciseName,
              role: e.exerciseRole,
              muscles: e.muscleGroups,
              set_scheme: style
                ? {
                  // A scheme copied in from a trainer's program can carry their name (#5019).
                  name: withoutTrainerName(style.name),
                  sets: style.sets.map(x => ({ percent_of_max: x.pct, reps: x.reps, rest_seconds: x.restSec })),
                }
                : null,
            }
          }),
        })),
        schedule: p.schedule
          ? {
            type: p.schedule.type,
            rest_after_sessions: p.schedule.restAfterN ?? null,
            days: (p.schedule.days ?? []).map(d => ({
              day: WEEKDAYS[d.dayOfWeek] ?? null,
              session: p.sessions.find(x => x.id === d.sessionId)?.name ?? 'rest',
            })),
          }
          : null,
        weekly_set_targets_by_muscle: Object.fromEntries(targets.map(t => [t.muscleGroup, t.targetSetsPerWeek])),
      })
    }
    return {
      data: { programs, page },
      rows: programs.length,
      reasons: {
        started_date: 'not started', total_weeks: 'open ended', set_scheme: 'no set scheme chosen',
        schedule: 'no schedule set', rest_after_sessions: 'not a rotation with fixed rest',
      },
    }
  },
})
