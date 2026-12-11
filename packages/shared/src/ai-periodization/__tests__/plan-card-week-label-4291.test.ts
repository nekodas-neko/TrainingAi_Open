/**
 * #4291: the session read's phase status carries the program's week and window from the same
 * `ProgramPhaseView` Plan progress reads, so the plan card's "week 3 of 4" cannot differ from it.
 * Pure; made-up names and numbers; local-midday fixtures.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  programPhaseView, programDeloadCheckOf, programWeekLabel, readProgramWeekCheck, readProgramDeloadCheck,
  type PhaseRow, type ProgramCompletion,
} from '../program-phase'
import { planTimeline } from '../plan-progress'
import { withProgramWeek } from '../../workout/read-session'
import { aiDynamicFallbackPhaseStatus } from '../../workout/session-data'

const TZ = 'Australia/Brisbane'
const at = (local: string) => new Date(`${local}+10:00`)
const NOW = at('2026-06-17T10:00:00')
const rows = (phase: PhaseRow['phase']): PhaseRow[] => ['upper', 'lower'].map(id => ({
  programSessionId: id, phase, phaseStartedAt: at('2026-06-01T00:00:00'), sessionsInPhase: 2, baselineComplete: true, pendingTransition: null,
}))
const done = (day: string): ProgramCompletion => ({ programSessionId: 'upper', completedAt: at(`${day}T12:00:00`) })
const view = programPhaseView(rows('accumulation'), [done('2026-06-02'), done('2026-06-09')], TZ, NOW, { accumulation: 4 })
const check = programDeloadCheckOf(view)
const state = { phase: 'accumulation' as const, sessionsInPhase: 2 }

describe('the plan card week (#4291)', () => {
  it('is the week and window Plan progress shows for the same view', () => {
    const t = planTimeline(view, NOW, TZ)!
    expect(programWeekLabel(check, 'accumulation')).toEqual({ weekNumber: t.weekNumber, windowWeeks: t.windowWeeks })
    expect(t.weekNumber).toBe(3)
    expect(t.windowWeeks).toBe(4)
  })

  it('reaches the open-ended phase status', () => {
    const s = withProgramWeek(aiDynamicFallbackPhaseStatus(state), check, state)!
    expect([s.weekNumber, s.windowWeeks, s.phaseSessionNumber]).toEqual([3, 4, 3])
  })

  it('leaves a deload, a baseline, a lagging type and a program with no week as they were', () => {
    const plain = aiDynamicFallbackPhaseStatus(state)
    expect(withProgramWeek(plain, check, { phase: 'intensification' as const })).toEqual(plain)
    expect(withProgramWeek(plain, null, state)).toEqual(plain)
    expect(withProgramWeek(plain, { ...check, aligned: false }, state)).toEqual(plain)
    const deload = aiDynamicFallbackPhaseStatus({ phase: 'deload', sessionsInPhase: 0 })
    expect(withProgramWeek(deload, { ...check, phase: 'deload' }, { phase: 'deload' as const })).toEqual(deload)
    expect(withProgramWeek(null, check, state)).toBeNull()
  })

  it('a program that is not ai_dynamic has no open-ended status, so it is untouched', () => {
    const cycle = { ...aiDynamicFallbackPhaseStatus(state), openEnded: undefined }
    expect(withProgramWeek(cycle, check, state)).toEqual(cycle)
  })

  it('the extra read costs 3 statements and only where the deload check skipped its own', async () => {
    const repo = {
      listSessionPeriodizationForProgram: vi.fn(async () => rows('accumulation') as never),
      listProgramCompletions: vi.fn(async () => [done('2026-06-02'), done('2026-06-09')]),
      listProgramPhases: vi.fn(async () => [] as never),
    }
    // A stamp-less plan: the deload check reads nothing, the week read does the one program read.
    const noStamp = { phase: 'accumulation', prescription: { programWeeksDoneAtPlan: null } }
    expect(await readProgramDeloadCheck(repo, 'u', 'p', noStamp, TZ, NOW)).toBeNull()
    expect(repo.listSessionPeriodizationForProgram).not.toHaveBeenCalled()
    const week = await readProgramWeekCheck(repo, 'u', 'p', noStamp, TZ, NOW)
    expect(programWeekLabel(week, 'accumulation')?.weekNumber).toBe(3)
    expect([repo.listSessionPeriodizationForProgram, repo.listProgramCompletions, repo.listProgramPhases].map(f => f.mock.calls.length)).toEqual([1, 1, 1])
    expect(await readProgramWeekCheck(repo, 'u', 'p', { phase: 'baseline' }, TZ, NOW)).toBeNull()
  })
})
