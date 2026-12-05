/**
 * #3901 item 1: an `ai_dynamic` program reads each phase's window from its phase set when one is
 * attached, and falls back to the built-in caps otherwise. No model call. Fixtures sit at local midday.
 */
import { describe, it, expect } from 'vitest'
import type { ProgramPhase } from '@trainingai/shared/types/program'
import type { SessionPeriodization } from '@trainingai/shared/types/ai-periodization'
import {
  phaseWindowsFromSet, programPhaseCapWeeks, programPhaseView, syncProgramPhase, programMoveMark, PROGRAM_PHASE_CAP_WEEKS,
  heldPhaseWindows, type PhaseRow, type ProgramPhaseRepo,
} from '../program-phase'
import { phaseFloors } from '../prompt'
import { buildTransitionRationale } from '../transition-rationale'

const TZ = 'Australia/Brisbane'
const DAY = 86_400_000
const at = (local: string) => new Date(`${local}+10:00`)

const phase = (position: number, durationCycles: number, phaseType: ProgramPhase['phaseType'], name = `phase ${position}`): ProgramPhase =>
  ({ id: `ph${position}`, phaseSetId: 'set', position, name, durationCycles, phaseType })

const SET_4321 = [
  phase(0, 4, 'normal', 'Build'), phase(1, 3, 'normal', 'Intensify'), phase(2, 2, 'peak', 'Peak'), phase(3, 1, 'deload', 'Rest'),
]

describe('phaseWindowsFromSet: cycles to training weeks', () => {
  it('a set of 4/3/2/1 gives windows of 4/3/2/1', () => {
    expect(phaseWindowsFromSet(SET_4321)).toEqual({ accumulation: 4, intensification: 3, realisation: 2, deload: 1 })
  })

  it('reads the phase type and order, never the name a person gave a phase', () => {
    const renamed = [phase(0, 5, 'normal', 'Zzz'), phase(1, 2, 'normal', 'Aaa'), phase(2, 1, 'peak', 'Deload'), phase(3, 2, 'deload', 'Peak')]
    expect(phaseWindowsFromSet(renamed)).toEqual({ accumulation: 5, intensification: 2, realisation: 1, deload: 2 })
  })

  it('orders by position, not by the order the rows arrive in', () => {
    expect(phaseWindowsFromSet([...SET_4321].reverse())).toEqual({ accumulation: 4, intensification: 3, realisation: 2, deload: 1 })
  })

  it('a set without a deload carries no deload window', () => {
    expect(phaseWindowsFromSet(SET_4321.slice(0, 3))).toEqual({ accumulation: 4, intensification: 3, realisation: 2 })
  })

  it('ignores testing, accessory, baseline, a third normal phase, and a phase of 0 cycles', () => {
    const set = [
      phase(0, 1, 'baseline'), phase(1, 4, 'normal'), phase(2, 3, 'normal'), phase(3, 9, 'normal'),
      phase(4, 1, 'testing'), phase(5, 0, 'peak'), phase(6, 0, 'accessory'), phase(7, 1, 'deload'),
    ]
    expect(phaseWindowsFromSet(set)).toEqual({ accumulation: 4, intensification: 3, deload: 1 })
  })

  it('an empty set, or no set, carries nothing', () => {
    expect(phaseWindowsFromSet([])).toEqual({})
  })

  const types = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}` }))

  it('5 per cycle and 5 types: one cycle is one week, unchanged for the owner', () => {
    expect(phaseWindowsFromSet(SET_4321, { sessionsPerCycle: 5, sessions: types(5) })).toEqual({ accumulation: 4, intensification: 3, realisation: 2, deload: 1 })
  })

  it('10 per cycle and 5 types: a cycle is 2 weeks', () => {
    expect(phaseWindowsFromSet(SET_4321, { sessionsPerCycle: 10, sessions: types(5) })).toEqual({ accumulation: 8, intensification: 6, realisation: 4, deload: 2 })
  })

  it('3 per cycle and 5 types: n cycles are ceil(0.6 n) weeks, never under 1', () => {
    expect(phaseWindowsFromSet(SET_4321, { sessionsPerCycle: 3, sessions: types(5) })).toEqual({ accumulation: 3, intensification: 2, realisation: 2, deload: 1 })
    expect(phaseWindowsFromSet([phase(0, 1, 'deload')], { sessionsPerCycle: 1, sessions: types(5) })).toEqual({ deload: 1 })
  })

  it('with no shape known a cycle is a week', () => {
    expect(phaseWindowsFromSet(SET_4321, { sessionsPerCycle: null, sessions: types(5) })).toEqual(phaseWindowsFromSet(SET_4321))
    expect(phaseWindowsFromSet(SET_4321, { sessionsPerCycle: 5, sessions: [] })).toEqual(phaseWindowsFromSet(SET_4321))
  })
})

describe('programPhaseCapWeeks', () => {
  it('with no windows it is the built-in caps, exactly as before', () => {
    for (const p of ['accumulation', 'intensification', 'realisation', 'deload'] as const) {
      expect(programPhaseCapWeeks(p, null)).toBe(PROGRAM_PHASE_CAP_WEEKS[p])
      expect(programPhaseCapWeeks(p, null, {})).toBe(PROGRAM_PHASE_CAP_WEEKS[p])
      expect(programPhaseCapWeeks(p, null, null)).toBe(PROGRAM_PHASE_CAP_WEEKS[p])
    }
    expect(programPhaseCapWeeks('baseline', null, { accumulation: 4 })).toBeNull()
  })

  it('a set of 4/3/2/1 gives caps of 4/3/2/1', () => {
    const w = phaseWindowsFromSet(SET_4321)
    expect(programPhaseCapWeeks('accumulation', null, w)).toBe(4)
    expect(programPhaseCapWeeks('intensification', null, w)).toBe(3)
    expect(programPhaseCapWeeks('realisation', null, w)).toBe(2)
    expect(programPhaseCapWeeks('deload', null, w)).toBe(1)
  })

  it('a set without a deload falls back for the deload only', () => {
    const w = phaseWindowsFromSet(SET_4321.slice(0, 3))
    expect(programPhaseCapWeeks('accumulation', null, w)).toBe(4)
    expect(programPhaseCapWeeks('deload', null, w)).toBe(PROGRAM_PHASE_CAP_WEEKS.deload)
  })

  it('a scheduled move\'s afterTrainingWeeks still wins over the phase set', () => {
    const pending = { newPhase: 'intensification' as const, reasoning: 'x', urgency: 'normal' as const, afterTrainingWeeks: 3 }
    expect(programPhaseCapWeeks('accumulation', pending, { accumulation: 4 })).toBe(3)
    // A pending move to some other phase is not the short block.
    expect(programPhaseCapWeeks('accumulation', { ...pending, newPhase: 'realisation' }, { accumulation: 4 })).toBe(4)
    // A later move's mark carries no override, so the set's window returns.
    expect(programPhaseCapWeeks('accumulation', programMoveMark('accumulation'), { accumulation: 4 })).toBe(4)
  })
})

describe('the program phase view reads its windows', () => {
  const start = at('2026-06-01T00:00:00')
  const tuesdayNoon = (week: number) => new Date(start.getTime() + (week * 7 + 1) * DAY + 12 * 3_600_000)
  const row: PhaseRow = { programSessionId: 'a', phase: 'intensification', phaseStartedAt: start, sessionsInPhase: 0, baselineComplete: true, pendingTransition: null }
  const completions = [0, 1].map(i => ({ programSessionId: 'a', completedAt: tuesdayNoon(i) }))

  it('capWeeks follows the set and the view carries the windows', () => {
    const w = phaseWindowsFromSet(SET_4321)
    const view = programPhaseView([row], completions, TZ, tuesdayNoon(2), w)
    expect(view.capWeeks).toBe(3)
    expect(view.windows).toEqual(w)
    expect(view.trainingWeeksDone).toBe(2)
  })

  it('with no windows it is the 5 weeks of today', () => {
    expect(programPhaseView([row], completions, TZ, tuesdayNoon(2)).capWeeks).toBe(5)
  })
})

describe('syncProgramPhase reads the phase set through the repo', () => {
  const start = at('2026-06-01T00:00:00')
  const stored = [{
    programSessionId: 'a', phase: 'accumulation', phaseStartedAt: start, sessionsInPhase: 0, baselineComplete: true,
    pendingTransition: programMoveMark('accumulation'),
  }] as unknown as SessionPeriodization[]
  const repoWith = (listProgramPhases?: ProgramPhaseRepo['listProgramPhases']): ProgramPhaseRepo => ({
    reconcileSessionsInPhase: async () => undefined,
    listSessionPeriodizationForProgram: async () => stored,
    listProgramCompletions: async () => [],
    setProgramPhase: async () => { throw new Error('no move') },
    setProgramPendingTransition: async () => undefined,
    realignProgramPhase: async () => undefined,
    voidSessionPrescription: async () => undefined,
    ...(listProgramPhases && { listProgramPhases }),
  })
  const now = at('2026-06-03T12:00:00')

  it('a program with a set of 4/3/2/1 gets a cap of 4', async () => {
    const view = await syncProgramPhase(repoWith(async () => SET_4321), 'u', 'p', TZ, now)
    expect(view.capWeeks).toBe(4)
  })

  it('a program with none gets 6, exactly as today', async () => {
    expect((await syncProgramPhase(repoWith(async () => []), 'u', 'p', TZ, now)).capWeeks).toBe(6)
    expect((await syncProgramPhase(repoWith(), 'u', 'p', TZ, now)).capWeeks).toBe(6)
  })

  it('a failed read of the set falls back and never fails the phase read', async () => {
    const view = await syncProgramPhase(repoWith(async () => { throw new Error('db down') }), 'u', 'p', TZ, now)
    expect(view.capWeeks).toBe(6)
  })
})

// #4258 item 4: the switch-over's scheduled 3-week accumulation has cap 3; the floor the prompt and the
// rationale print comes from the same view, so it is never 4 in a block forced out at week 3.
describe('the floor follows the window the program is held to (#4258)', () => {
  const start = at('2026-06-01T00:00:00')
  const short = { newPhase: 'intensification' as const, reasoning: 'x', urgency: 'normal' as const, afterTrainingWeeks: 3 }
  const rows = (pendingTransition: PhaseRow['pendingTransition']): PhaseRow[] =>
    ['upper', 'lower'].map(id => ({ programSessionId: id, phase: 'accumulation' as const, phaseStartedAt: start, sessionsInPhase: 0, baselineComplete: true, pendingTransition }))
  const view = (pending: PhaseRow['pendingTransition']) => programPhaseView(rows(pending), [], TZ, at('2026-06-17T10:00:00'), phaseWindowsFromSet(SET_4321))

  it('a scheduled 3-week block gives a floor of 3, as its cap is 3', () => {
    const v = view(short)
    expect(v.capWeeks).toBe(3)
    expect(heldPhaseWindows(v).accumulation).toBe(3)
    expect(phaseFloors(heldPhaseWindows(v)).accumulation).toBe(3)
    const text = buildTransitionRationale('accumulation', 'intensification', 'strength',
      { trainingWeeksInPhase: 3, rm1Trend: 'up', rpeDelta: 0, floorWeeks: phaseFloors(heldPhaseWindows(v)).accumulation })!
    expect(text).toContain('eligibility floor 3')
    expect(text).not.toContain('eligibility floor 4')
  })

  it('with no scheduled block the window is the set\'s, and the other phases are never changed', () => {
    const v = view(null)
    expect(heldPhaseWindows(v)).toEqual({ accumulation: 4, intensification: 3, realisation: 2, deload: 1 })
    expect(heldPhaseWindows(view(short))).toMatchObject({ intensification: 3, realisation: 2, deload: 1 })
  })
})
