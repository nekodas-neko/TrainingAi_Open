/**
 * #3901 item 4 (owner, 20 Nov): the "how are we tracking" block the prescription prompt carries. Code
 * writes it from the plan-progress reader (`readPlanProgress`), the same reader the screen reads. The
 * model reads it as context. Nothing it answers is shown or used as a number, and the output schema is
 * unchanged.
 *
 * One difference from the screen (#5136): after a break of 14 days or more, the model's "reps hit" and
 * "effort answers" count only what was logged since it, while the screen keeps counting the whole phase.
 *
 * Lift names are the lifter's own text, so they go through `promptLineName`; everything else is a
 * number or a fixed word. Returns null when there is nothing to say (the program is not on one phase),
 * so a prompt without it is byte-identical to before.
 */
import { promptLineName } from './prompt'
import type { PlanProgress } from './plan-progress'

/** The most lifts named, so the block stays short whatever the program holds. */
export const TRACKING_BLOCK_MAX_LIFTS = 8

const pct = (share: number) => `${Math.round(share * 100)}%`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function renderTrackingBlock(progress: PlanProgress, opts: { sessionsOfThisType: number }): string | null {
  const t = progress.timeline
  if (!t) return null
  const a = progress.adherence
  const lines: string[] = []

  lines.push(`Phase: ${t.currentPhase}, training week ${t.weekNumber} of ${t.windowWeeks}.`)
  if (t.overrunWeeks > 0) {
    lines.push(`Overrun by ${plural(t.overrunWeeks, 'week')}: the window for this phase is ${t.windowWeeks}, so the program is past it and the next phase is due now.`)
  }
  lines.push(`This session type: ${plural(opts.sessionsOfThisType, 'session')} in the phase.`)

  if (a.sessions.planned > 0) {
    lines.push(`Sessions over the finished weeks: ${a.sessions.done} done of ${a.sessions.planned} planned; this week ${a.thisWeek.done} of ${a.thisWeek.planned}.`)
  } else {
    lines.push(`Sessions this week: ${a.thisWeek.done} of ${a.thisWeek.planned}; no week of the phase is finished yet.`)
  }
  const noRepsFigure = a.nothingLoggedSinceBreak ? 'nothing logged since a break of 14 days or more' : 'no planned sets to compare'
  lines.push(`Prescribed reps hit: ${a.repsHitShare == null ? noRepsFigure : pct(a.repsHitShare)}.`)
  lines.push(`Rest kept (a full rest before the set): ${a.restKeptShare == null ? 'no measured rests' : `${pct(a.restKeptShare)} of sets`}.`)
  if (a.effortByWeek.length > 0) {
    const weeks = a.effortByWeek.map(w => `week of ${w.weekStart}: ${w.easier} easier, ${w.asExpected} as expected, ${w.harder} harder`)
    lines.push(`Effort answers (the lifter's taps after a lift): ${weeks.join('; ')}.`)
  }

  const trends = progress.lifts.slice(0, TRACKING_BLOCK_MAX_LIFTS)
    .filter(l => l.e1rm.points.length > 0 || l.sessions.length > 0)
    .map(l => `${promptLineName(l.exerciseName)} ${l.e1rm.trend ?? 'no trend yet'}`)
  if (trends.length > 0) lines.push(`Main lifts' estimated 1RM trend (latest estimate in this phase against the one before): ${trends.join(', ')}.`)

  return [
    'Block tracking (worked out by code from the stored plan and logs; context only. Do not repeat these figures as findings):',
    ...lines.map(l => `  ${l}`),
  ].join('\n')
}
