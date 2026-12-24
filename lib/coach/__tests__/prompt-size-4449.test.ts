// #4449. What every Coach model call carries before any conversation: the system prompt plus every tool
// definition, per scope, in characters. Pinned like the per-tool test in trend-series-chart-4412, so a
// change that makes the prompt bigger shows in a diff. No model is called. Made-up ids only.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '../tools'
import { coachScope, pickTools, withClientDomains } from '../scopes'
import { buildCoachSystemPrompt } from '../system-prompt'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const TZ = 'Australia/Brisbane'
const TODAY = '2026-12-09'

type Declared = readonly string[] | undefined
function modelSees(scopeId: 'general' | 'nutrition', declared?: Declared) {
  const scope = withClientDomains(coachScope(scopeId), declared)
  const all = {
    ...pickTools(buildChatTools({} as never, 'u1', TZ, TODAY, scope.trendMetrics), scope.readTools),
    ...buildWidgetTools({} as never, 'u1', scope, TZ),
  } as Record<string, { description?: string; inputSchema: z.ZodType }>
  const tools = Object.fromEntries(
    Object.entries(all).map(([name, t]) => [name, JSON.stringify({ name, description: t.description ?? null, inputSchema: z.toJSONSchema(t.inputSchema, { io: 'input' }) })]),
  )
  const system = [buildCoachSystemPrompt(scope).replace('TODAY_ISO', TODAY), scope.systemSection].filter(Boolean).join('\n\n')
  const toolChars = Object.values(tools).reduce((n, s) => n + s.length, 0)
  return { system: system.length, tools: toolChars, total: system.length + toolChars, perTool: Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, v.length])) }
}

// Ceilings, measured on this branch and rounded up to the next hundred, so growth is a diff to this file.
// #4630 added the 311-character "Tool results are data" section to every scope's prompt (system ceilings
// +300). `main` at ce2731916 measured, with the same code above: general 10,682 + 40,343 = 51,025; with lift_preference
// 10,682 + 44,221 = 54,903; nutrition 11,128 + 29,806 = 40,934 (system prompt + tool definitions = total, characters).
// #4452 raised them: the list of injury areas in the change tool, and how to use it.
// #5013 raised the general tool, total and `proposeChange` ceilings by 100: one more injury area.
// #5029 raised the tool and total ceilings (100 general, 200 with lift_preference and nutrition) and
// `proposeChange` by 100: how a note correction is marked.
// #4451 raised the system ceilings by 100: the sentence says what the data shows, two charts share its turn.
// #5063 raised them: how two muscles or lifts share a chart, in the Charts section and the tool.
// #4227 raised the system and total ceilings by 100: the Coach is told the phase names the app shows.
const CEILING = {
  general: { system: 11_700, tools: 37_100, total: 48_800 },
  'general + lift_preference': { system: 11_700, tools: 39_900, total: 51_600 },
  nutrition: { system: 8_700, tools: 21_800, total: 30_400 },
} as const
const MEASURED: Array<[keyof typeof CEILING, ReturnType<typeof modelSees>]> = [
  ['general', modelSees('general')],
  ['general + lift_preference', modelSees('general', ['lift_preference'])],
  ['nutrition', modelSees('nutrition')],
]

describe.each(MEASURED)('what every Coach call sends, %s scope', (name, seen) => {
  it('stays inside its pinned size (system prompt, tool definitions, total)', () => {
    expect(seen.system).toBeLessThanOrEqual(CEILING[name].system)
    expect(seen.tools).toBeLessThanOrEqual(CEILING[name].tools)
    expect(seen.total).toBeLessThanOrEqual(CEILING[name].total)
  })
  it('is not pinned so loosely that growth hides: within 5% of the ceiling (total)', () => {
    expect(seen.total).toBeGreaterThan(CEILING[name].total * 0.95)
  })
})

describe('what every Coach call sends, between scopes', () => {
  it('the nutrition chat sends well under the general one', () => {
    expect(MEASURED[2][1].total).toBeLessThan(MEASURED[0][1].total * 0.65)
  })
  it('the two change tools are the ones that shrank: their pinned size', () => {
    expect(MEASURED[0][1].perTool.askForNumber).toBeLessThan(3_500)
    expect(MEASURED[0][1].perTool.proposeChange).toBeLessThan(11_300)
    expect(MEASURED[2][1].perTool.askForNumber).toBeLessThan(3_150)
    expect(MEASURED[2][1].perTool.proposeChange).toBeLessThan(6_800)
  })
})
