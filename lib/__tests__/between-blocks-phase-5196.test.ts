import { describe, it, expect } from 'vitest'
import { buildAutomaticPhaseStatus } from '@trainingai/shared/phase-engine'
import { shownPhaseName } from '@trainingai/shared/ai-periodization/status-labels'
import { sessionContextLabel } from '@/components/workout/utils'
import type { ProgramPhase, ProgramPhaseType } from '@trainingai/shared/types/program'

const phases = (rows: [string, ProgramPhaseType, number][]): ProgramPhase[] =>
  rows.map(([name, phaseType, durationCycles], position) => ({ id: name, phaseSetId: 's', position, name, phaseType, durationCycles }))
const at = (list: ProgramPhase[], count: number) => buildAutomaticPhaseStatus(list, count, {}, '2026-12-16', 1)

describe('the phase between blocks (#5196)', () => {
  it.each<[string, [string, ProgramPhaseType, number][], string]>([
    ['the open-ended phase of the built-in sets', [['Build', 'normal', 1], ['Deload', 'deload', 1], ['Accessory', 'accessory', 0]], 'Accessory'],
    ['never a zero-length deload', [['Build', 'normal', 1], ['Deload', 'deload', 0]], 'Build'],
    ['the first ordinary phase where there is none', [['Volume', 'normal', 1], ['Max', 'testing', 1], ['Deload', 'deload', 1]], 'Volume'],
    ['not the peak phase a set ends on', [['Build', 'normal', 1], ['Peak', 'peak', 1]], 'Build'],
    ['not the testing phase a set ends on', [['Base', 'baseline', 1], ['Build', 'normal', 1], ['Max', 'testing', 1]], 'Build'],
    ['an ordinary phase of no length', [['Spare', 'normal', 0], ['Max', 'testing', 1]], 'Spare'],
    ['anything but a deload where there is no ordinary one', [['Max', 'testing', 1], ['Deload', 'deload', 1]], 'Max'],
  ])('is %s', (_label, rows, name) => {
    const status = at(phases(rows), 9)
    expect(status).toMatchObject({ blockComplete: true, isDeloadActive: false, phase: { name } })
    expect(shownPhaseName(status)).toBe('Between blocks')
    expect(sessionContextLabel(status as never, false)).toBe('Between blocks · ')
  })

  it('leaves a block still running as it was', () => {
    const list = phases([['Build', 'normal', 1], ['Deload', 'deload', 1], ['Accessory', 'accessory', 0]])
    expect(at(list, 1)).toMatchObject({ blockComplete: false, isDeloadActive: true, phase: { name: 'Deload' }, cycleInPhase: 1 })
  })
})
