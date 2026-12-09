// #4411: the injury text the model reads, and the stored values it is given, tested as text. No model is called.
import { describe, it, expect, vi } from 'vitest'
import { buildWidgetTools } from '@/lib/coach/tools'
import { USER_TEXT_NOTE } from '@trainingai/shared/ai/untrusted-text'

type Tool = { description?: string; execute: () => Promise<{ activeInjuries: { id: string }[]; activeInjuriesNote?: string }> }

describe('changing an injury that is already logged (#4411)', () => {
  const tools = (injuries: unknown[]) => buildWidgetTools({
    getUserGoals: vi.fn(async () => ({})),
    getNutritionTargets: vi.fn(async () => null),
    listInjuries: vi.fn(async () => injuries),
    getActiveProgram: vi.fn(async () => null),
  } as never, 'user-1') as unknown as Record<string, Tool>

  it('tells the model to give the stored area, severity and notes as `from` when it changes a logged injury', () => {
    expect(tools([]).proposeChange.description?.replace(/\s+/g, ' ')).toContain(
      'To change an injury already logged, give its stored area, severity and notes from getGoalsAndInjuries as `from`.',
    )
  })

  it('returns the notes of each active injury, so a stored note can be named', async () => {
    const out = await tools([
      { id: 'i1', muscleName: 'left shoulder', severity: 'mild', notes: 'Pinches overhead', startedDate: '2026-11-01', resolvedDate: null },
      { id: 'i2', muscleName: 'right knee', severity: 'moderate', notes: null, startedDate: '2026-11-02', resolvedDate: null },
      { id: 'i3', muscleName: 'neck', severity: 'mild', notes: 'old', startedDate: '2026-10-01', resolvedDate: '2026-10-20' },
    ]).getGoalsAndInjuries.execute()
    expect(out.activeInjuries).toEqual([
      { id: 'i2', muscleName: 'right knee', severity: 'moderate', notes: null, since: '2026-11-02' },
      { id: 'i1', muscleName: 'left shoulder', severity: 'mild', notes: 'Pinches overhead', since: '2026-11-01' },
    ])
  })

  it('lists at most eight active injuries, and marks the notes as the person\'s own text with the shared sentence', async () => {
    const many = Array.from({ length: 10 }, (_, n) => ({
      id: `i${n}`, muscleName: `area ${n}`, severity: 'mild', notes: 'x'.repeat(1000), startedDate: `2026-11-${String(10 + n).padStart(2, '0')}`, resolvedDate: null,
    }))
    const out = await tools(many).getGoalsAndInjuries.execute()
    expect(out.activeInjuries).toHaveLength(8)
    expect((out.activeInjuries as unknown as { notes: string }[])[0].notes).toHaveLength(1000)
    expect(out.activeInjuriesNote).toBe(USER_TEXT_NOTE)
  })
})
