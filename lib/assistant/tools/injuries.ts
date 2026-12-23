import { z } from 'zod'
import { activeInjuries } from '@trainingai/shared/workout/injury-context'
import { defineTool, pageInput, paginate } from '../tool'

export const injuriesTool = defineTool({
  name: 'injuries',
  area: 'injuries',
  description: 'Injuries, current and past, with severity, dates and the person\'s own note. Current ones first.',
  input: z.object({ status: z.enum(['all', 'current', 'resolved']).optional(), ...pageInput }).strict(),
  async run(ctx, args) {
    const all = await ctx.repo.listInjuries(ctx.userId)
    // "Current" is the app's own rule, the one training plans around.
    const current = new Set(activeInjuries(all).map(i => i.id))
    const status = args.status ?? 'all'
    const rows = all
      .filter(i => status === 'all' || (status === 'current') === current.has(i.id))
      .sort((a, b) => Number(current.has(b.id)) - Number(current.has(a.id)) || b.startedDate.localeCompare(a.startedDate))
      .map(i => ({
        area_of_body: i.muscleName,
        severity: i.severity,
        current: current.has(i.id),
        started_date: i.startedDate,
        resolved_date: i.resolvedDate,
        note: i.notes,
      }))
    const { items, page } = paginate(rows, args, 100)
    return {
      data: { injuries: items, page },
      rows: items.length,
      reasons: { resolved_date: 'still current', note: 'no note written' },
    }
  },
})
