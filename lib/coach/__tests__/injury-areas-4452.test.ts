// #4452. The model picks an injury's area from the one list the editors use; anything else is refused by the
// tool's own schema. No model is called.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { INJURY_AREAS } from '@trainingai/shared/injury-area'
import { PatchChangeSchema } from '@trainingai/shared/coach/patch'
import { buildWidgetTools } from '../tools'
import { coachScope } from '../scopes'
import { buildCoachSystemPrompt } from '../system-prompt'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const proposal = (to: string, from: string | null = null) => ({
  kind: 'change_preview', title: 'Log it',
  patch: { domain: 'injury', targetId: null, changes: [{ id: 'c1', field: 'muscleName', from, to }, { id: 'c2', field: 'notes', from: null, to: 'Left' }] },
})
const schema = (buildWidgetTools({} as never, 'u1') as unknown as Record<string, { inputSchema: z.ZodType }>).proposeChange.inputSchema

describe('the Coach tool for an injury', () => {
  it('accepts every listed area, with the side in the note', () => {
    expect(INJURY_AREAS).toHaveLength(18)
    for (const area of INJURY_AREAS) expect(schema.safeParse(proposal(area)).success, area).toBe(true)
  })

  it('refuses anything else, a joint included', () => {
    for (const area of ['Left shoulder', 'shoulder', 'rotator cuff', 'knee', 'wrist', 'Shoulders'])
      expect(schema.safeParse(proposal(area)).success, area).toBe(false)
  })

  it('shows the model the list', () => {
    expect(JSON.stringify(z.toJSONSchema(schema, { io: 'input' }))).toContain(JSON.stringify(INJURY_AREAS))
  })

  it('still applies a card saved before the change', () => {
    expect(PatchChangeSchema.safeParse({ id: 'c1', field: 'muscleName', from: null, to: 'Left shoulder' }).success).toBe(true)
  })

  it('is told to ask about a spot that is not a muscle', () => {
    expect(buildCoachSystemPrompt(coachScope('general'))).toContain('Never pick one for them.')
  })

  it('has no second copy of the list in either editor', () => {
    for (const file of ['mobile/src/features/workouts/components/InjuryEditor.tsx', 'components/health/injury-sheet.tsx']) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).toContain('INJURY_AREAS')
      expect(source, file).not.toContain("'hip flexors'")
    }
  })
})
