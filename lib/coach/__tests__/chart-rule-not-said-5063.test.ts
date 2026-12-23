// #5063. The chart check takes several muscles or lifts in one chart, so nothing the Coach sends may still
// say a chart holds one: the model would not try, and the person gets one of the two they asked for.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '../tools'
import { COACH_SCOPES, coachScope, pickTools, withClientDomains } from '../scopes'
import { buildCoachSystemPrompt } from '../system-prompt'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const ONE_PER_CHART = /chart (?:holds|shows|takes) (?:only )?one (?:muscle|lift|exercise)|one (?:muscle|lift|exercise) (?:per|to a|in a) chart/i

function everythingSent(scopeId: keyof typeof COACH_SCOPES): string {
  const scope = withClientDomains(coachScope(scopeId), ['lift_preference'])
  const tools = {
    ...pickTools(buildChatTools({} as never, 'u1', 'Australia/Brisbane', '2026-12-09', scope.trendMetrics), scope.readTools),
    ...buildWidgetTools({} as never, 'u1', scope, 'Australia/Brisbane'),
  } as Record<string, { description?: string; inputSchema: z.ZodType }>
  return [
    buildCoachSystemPrompt(scope),
    scope.systemSection,
    ...Object.values(tools).flatMap(t => [t.description, JSON.stringify(z.toJSONSchema(t.inputSchema, { io: 'input' }))]),
  ].filter(Boolean).join('\n')
}

describe('#5063: no Coach text still says a chart holds one muscle or lift', () => {
  it.each(Object.keys(COACH_SCOPES) as Array<keyof typeof COACH_SCOPES>)('%s scope', scope => {
    expect(everythingSent(scope)).not.toMatch(ONE_PER_CHART)
  })
})
