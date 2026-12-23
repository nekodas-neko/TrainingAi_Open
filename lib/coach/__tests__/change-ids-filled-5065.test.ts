// #5065: a change with a missing or repeated id is not refused. The server fills one in before the schema
// check, for every proposal domain, and Preview, Apply and Undo then find the change by it. The model is a
// stub. Made-up values.
import { describe, it, expect, vi } from 'vitest'
import { generateText } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { buildWidgetTools } from '../tools'
import { COACH_SCOPES } from '../scopes'
import { CoachPatchSchema, fillChangeIds, hasUniqueChangeIds } from '../patch'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const tools = buildWidgetTools({} as never, 'u1', COACH_SCOPES.general, 'Australia/Brisbane')

/** What the client is sent for one model call of `toolName`, through the SDK's own schema check. */
async function called(toolName: 'proposeChange' | 'askForNumber', input: unknown) {
  const model = new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: 'tool-call', toolCallId: 't', toolName, input: JSON.stringify(input) }],
      finishReason: { unified: 'tool-calls', raw: undefined },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
      warnings: [],
    }),
  })
  const res = await generateText({ model, tools, prompt: 'x' })
  return res.toolCalls[0] as unknown as { invalid?: boolean; input: { patch: z.infer<typeof CoachPatchSchema> } }
}

const card = (changes: unknown[], domain = 'nutrition_targets') =>
  ({ kind: 'change_preview', title: 'Targets', patch: { domain, targetId: null, changes } })

describe('change ids', () => {
  it('fills missing ones, so the call is not refused', async () => {
    const call = await called('proposeChange', card([{ field: 'calories', from: 2000, to: 2100 }, { field: 'proteinG', from: 150, to: 160 }]))
    expect(call.invalid).toBeFalsy()
    expect(call.input.patch.changes.map(c => c.id)).toEqual(['c1', 'c2'])
    expect(CoachPatchSchema.safeParse(call.input.patch).success).toBe(true)
  })

  it('replaces a repeated or empty one and keeps the others', async () => {
    const call = await called('proposeChange', card([
      { id: 'c2', field: 'calories', from: 2000, to: 2100 },
      { id: 'c2', field: 'proteinG', from: 150, to: 160 },
      { id: '', field: 'fatG', from: 60, to: 70 },
    ]))
    expect(call.input.patch.changes.map(c => c.id)).toEqual(['c2', 'c1', 'c3'])
    expect(hasUniqueChangeIds(call.input.patch)).toBe(true)
  })

  it('does so for the dial and for another domain', async () => {
    const dial = await called('askForNumber', { kind: 'number_dial', title: 'Steps', patch: { domain: 'user_goals', targetId: null, changes: [{ field: 'stepsGoal', from: 8000, to: 9000 }] } })
    const injury = await called('proposeChange', card([{ field: 'muscleName', from: null, to: 'shoulders' }, { field: 'severity', from: null, to: 'mild' }], 'injury'))
    for (const call of [dial, injury]) {
      expect(call.invalid).toBeFalsy()
      expect(call.input.patch.changes.every(c => c.id)).toBe(true)
    }
  })

  it('leaves a wrong change wrong, and what is not a list alone', async () => {
    expect((await called('proposeChange', card([{ field: 'calories', from: 2000 }]))).invalid).toBe(true)
    expect(fillChangeIds('x')).toBe('x')
    expect(fillChangeIds([null])).toEqual([null])
  })
})
