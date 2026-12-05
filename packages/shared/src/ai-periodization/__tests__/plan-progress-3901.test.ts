/**
 * #3901 item 3: the plan-progress reader. Pure: fixtures are stored rows, no model call. Every fixture
 * time is local midday (Brisbane, no daylight saving) unless a test is about a midnight edge. Names and
 * numbers are made up.
 */
import { describe, it, expect } from 'vitest'
import type { SessionReadLog, SessionReadSet } from '../session-read'
import {
  programPhaseView, phaseWindowsFromSet, type PhaseRow, type ProgramCompletion,
} from '../program-phase'
import { readPlanProgress, planTimeline, reasonLine, PLAN_PROGRESS_LAST_SESSIONS, type PlanProgressLift } from '../plan-progress'

const TZ = 'Australia/Brisbane'
const at = (local: string) => new Date(`${local}+10:00`)
const START = at('2026-06-01T00:00:00') // a Monday's local midnight
const SET_4321 = phaseWindowsFromSet([
  { position: 0, durationCycles: 4, phaseType: 'normal' }, { position: 1, durationCycles: 3, phaseType: 'normal' },
  { position: 2, durationCycles: 2, phaseType: 'peak' }, { position: 3, durationCycles: 1, phaseType: 'deload' },
])

const TYPES = ['upper', 'lower']
const row = (phase: PhaseRow['phase'], over: Partial<PhaseRow> = {}): PhaseRow[] =>
  TYPES.map(id => ({ programSessionId: id, phase, phaseStartedAt: START, sessionsInPhase: 0, baselineComplete: true, pendingTransition: null, ...over }))

/** A set that met its plan: 100 kg × 5, 180 s rest planned and taken. */
const set = (n: number, over: Partial<SessionReadSet> = {}): SessionReadSet => ({
  setNumber: n, reps: 5, weightKg: 100, plannedReps: 5, plannedWeightKg: 100, plannedPct: 80,
  restTimeSec: 180, plannedRestSec: 180, rpe: null, rpeSource: null, ...over,
})
let seq = 0
const log = (day: string, name: string, over: Partial<SessionReadLog> = {}, sets: SessionReadSet[] = [set(1), set(2), set(3)], programSessionId = 'upper'): SessionReadLog => ({
  exerciseLogId: `el${++seq}`, workoutSessionId: `${programSessionId}-${day}`, programSessionId, exerciseName: name,
  loggedAt: at(`${day}T12:00:00`), estimated1rm: 120, exerciseDeloaded: false, exerciseType: 'barbell',
  session: { completed: true, isEarlyDeload: false, wasOverride: false, intensityMode: null, phaseType: 'normal', hrDense: null },
  effortVsPlan: null, effortSource: null, sets, ...over,
})
const done = (day: string, programSessionId = 'upper'): ProgramCompletion => ({ programSessionId, completedAt: at(`${day}T12:00:00`) })

const BENCH: PlanProgressLift = { exerciseName: 'Bench', role: 'primary', weightStepKg: 2.5, repCeiling: 8 }
const CURL: PlanProgressLift = { exerciseName: 'Curl', role: 'accessory', weightStepKg: 1, repCeiling: 12 }
const ROW: PlanProgressLift = { exerciseName: 'Row', role: 'secondary', weightStepKg: 2.5, repCeiling: 10 }

describe('the timeline', () => {
  // Phase began Mon 1 Jun on accumulation, a 4-week window. Sessions in weeks of 1 and 8 Jun.
  const viewIn = (now: string, completions: ProgramCompletion[], phase: PhaseRow['phase'] = 'accumulation') =>
    programPhaseView(row(phase), completions, TZ, at(now), SET_4321)

  it('a block in week 3 of 4', () => {
    const view = viewIn('2026-06-17T10:00:00', [done('2026-06-02'), done('2026-06-09')])
    const t = planTimeline(view, at('2026-06-17T10:00:00'), TZ)!
    expect(t.currentPhase).toBe('accumulation')
    expect(t.weekNumber).toBe(3)
    expect(t.trainingWeeksDone).toBe(2)
    expect(t.windowWeeks).toBe(4)
    expect(t.overrunWeeks).toBe(0)
    expect(t.phases.map(p => [p.phase, p.windowWeeks, p.state])).toEqual([
      ['accumulation', 4, 'current'], ['intensification', 3, 'upcoming'], ['realisation', 2, 'upcoming'], ['deload', 1, 'upcoming'],
    ])
    // Weeks 3 and 4 remain, so the move is due at the Monday after week 4 (22 Jun): 29 Jun.
    expect(t.nextPhase).toBe('intensification')
    expect(t.nextPhaseDue).toBe('2026-06-29')
  })

  it('an overrun: week 6 of a 4-week window is 2 weeks over, and the move is due now', () => {
    const view = viewIn('2026-07-08T10:00:00', ['2026-06-02', '2026-06-09', '2026-06-16', '2026-06-23', '2026-06-30'].map(d => done(d)))
    const t = planTimeline(view, at('2026-07-08T10:00:00'), TZ)!
    expect(t.weekNumber).toBe(6)
    expect(t.windowWeeks).toBe(4)
    expect(t.overrunWeeks).toBe(2)
    expect(t.nextPhaseDue).toBe('2026-07-08')
  })

  it('with no phase set the windows are the built-in 6/5/2/1', () => {
    const view = programPhaseView(row('intensification'), [done('2026-06-02')], TZ, at('2026-06-10T10:00:00'))
    const t = planTimeline(view, at('2026-06-10T10:00:00'), TZ)!
    expect(t.phases.map(p => p.windowWeeks)).toEqual([6, 5, 2, 1])
    expect(t.phases.map(p => p.state)).toEqual(['past', 'current', 'upcoming', 'upcoming'])
  })

  it('the switch-over\'s short block is the current phase\'s window', () => {
    const view = programPhaseView(
      row('accumulation', { pendingTransition: { newPhase: 'intensification', reasoning: 'x', urgency: 'normal', afterTrainingWeeks: 3 } }),
      [done('2026-06-02')], TZ, at('2026-06-10T10:00:00'), SET_4321,
    )
    const t = planTimeline(view, at('2026-06-10T10:00:00'), TZ)!
    expect(t.windowWeeks).toBe(3)
    expect(t.phases[0].windowWeeks).toBe(3)
  })

  it('has no timeline while the program is not on one phase', () => {
    const rows = [row('accumulation')[0], { ...row('deload')[1], phaseStartedAt: at('2026-06-03T00:00:00') }]
    expect(planTimeline(programPhaseView(rows, [], TZ, at('2026-06-10T10:00:00')), at('2026-06-10T10:00:00'), TZ)).toBeNull()
  })
})

describe('adherence', () => {
  const now = at('2026-06-17T10:00:00') // week 3
  const view = programPhaseView(row('accumulation'), [done('2026-06-02'), done('2026-06-04', 'lower'), done('2026-06-09')], TZ, now, SET_4321)
  const input = (logs: SessionReadLog[]) => ({ view, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs })

  it('counts sessions done against planned over the finished weeks, and names the missed type', () => {
    const logs = [
      log('2026-06-02', 'Bench'), log('2026-06-04', 'Bench', {}, undefined, 'lower'), // week 1: both types
      log('2026-06-09', 'Bench'), // week 2: upper only: lower missed
      log('2026-06-16', 'Bench'), // this week
    ]
    const a = readPlanProgress(input(logs)).adherence
    expect(a.sessions).toEqual({ done: 3, planned: 4 })
    expect(a.weeks.map(w => [w.weekStart, w.done, w.planned, w.missedTypeIds])).toEqual([
      ['2026-06-01', 2, 2, []], ['2026-06-08', 1, 2, ['lower']],
    ])
    expect(a.thisWeek).toEqual({ done: 1, planned: 2 })
  })

  it('counts distinct types: two sessions of one type are one done, so done + missed is planned', () => {
    const logs = [
      log('2026-06-02', 'Bench'), log('2026-06-04', 'Bench'), // week 1: upper twice, lower missed
      log('2026-06-09', 'Bench'), log('2026-06-10', 'Bench', {}, undefined, 'lower'),
      log('2026-06-16', 'Bench'), log('2026-06-17', 'Bench', { workoutSessionId: 'second-upper' }), // this week: upper twice
    ]
    const a = readPlanProgress(input(logs)).adherence
    expect(a.weeks.map(w => [w.done, w.planned, w.missedTypeIds])).toEqual([[1, 2, ['lower']], [2, 2, []]])
    for (const w of a.weeks) expect(w.done + w.missedTypeIds.length).toBe(w.planned)
    expect(a.sessions).toEqual({ done: 3, planned: 4 })
    expect(a.thisWeek).toEqual({ done: 1, planned: 2 })
  })

  it('a session with no program type, or a type the program no longer has, counts for none', () => {
    const logs = [log('2026-06-02', 'Bench', { programSessionId: null }), log('2026-06-03', 'Bench', {}, undefined, 'gone')]
    const a = readPlanProgress(input(logs)).adherence
    expect(a.weeks[0]).toMatchObject({ done: 0, planned: 2, missedTypeIds: ['upper', 'lower'] })
  })

  it('#4258: a workout that ran over a Sunday midnight counts in the week it was completed, as the phase view buckets it', () => {
    // Started Sun 7 Jun, finished Mon 8 Jun (week 2); `done` is its completion, as the view reads it.
    const v = programPhaseView(row('accumulation'), [done('2026-06-02'), done('2026-06-08', 'lower')], TZ, now, SET_4321)
    const logs = [
      log('2026-06-02', 'Bench'),
      log('2026-06-07', 'Bench', { workoutSessionId: 'lower-long' }, undefined, 'lower'),
      log('2026-06-08', 'Row', { workoutSessionId: 'lower-long' }, undefined, 'lower'),
    ]
    const a = readPlanProgress({ view: v, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs }).adherence
    expect(a.weeks.map(w => [w.weekStart, w.done, w.missedTypeIds])).toEqual([
      ['2026-06-01', 1, ['lower']], ['2026-06-08', 1, ['upper']],
    ])
  })

  it('counts a workout once, whatever number of its lifts were logged', () => {
    const logs = [log('2026-06-02', 'Bench'), log('2026-06-02', 'Row')]
    expect(readPlanProgress(input(logs)).adherence.sessions.done).toBe(1)
  })

  it('leaves out sessions before the phase and unfinished or early-deload ones', () => {
    const logs = [
      log('2026-05-26', 'Bench'),
      log('2026-06-02', 'Bench', { session: { ...log('2026-06-02', 'x').session, completed: false } }),
      log('2026-06-03', 'Bench', { session: { ...log('2026-06-02', 'x').session, isEarlyDeload: true } }),
    ]
    expect(readPlanProgress(input(logs)).adherence.sessions).toEqual({ done: 0, planned: 4 })
  })

  it('a phase begun after its Monday, with a session before the move that week, starts counting at the next Monday', () => {
    const thursday = at('2026-06-04T09:00:00')
    const v = programPhaseView(row('accumulation', { phaseStartedAt: thursday }), [done('2026-06-02')], TZ, now, SET_4321)
    const a = readPlanProgress({ view: v, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs: [log('2026-06-05', 'Bench')] }).adherence
    expect(a.weeks.map(w => w.weekStart)).toEqual(['2026-06-08'])
  })

  it('a phase begun after its Monday with no earlier session that week counts that week, as the timeline does (#4249)', () => {
    const wednesday = at('2026-06-03T09:00:00')
    const v = programPhaseView(row('accumulation', { phaseStartedAt: wednesday }), [done('2026-06-04')], TZ, now, SET_4321)
    const a = readPlanProgress({ view: v, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs: [log('2026-06-04', 'Bench')] }).adherence
    expect(a.weeks.map(w => w.weekStart)).toEqual(['2026-06-01', '2026-06-08'])
    expect(v.firstCountedWeek).toBe('2026-06-01')
  })

  it('the share of reps hit and of rest kept', () => {
    const short: SessionReadSet[] = [set(1), set(2, { reps: 3, restTimeSec: 60 }), set(3, { reps: 5, restTimeSec: 180 })]
    const a = readPlanProgress(input([log('2026-06-02', 'Bench', {}, short)])).adherence
    expect(a.repsHitShare).toBeCloseTo(13 / 15)
    // Rest before set 2 is 180/180 (full); before set 3 is 60/180 (short): the first set has none.
    expect(a.restKeptShare).toBeCloseTo(1 / 2)
  })

  it('a freestyle workout in the week moves none of the reps, rest or effort shares', () => {
    const short: SessionReadSet[] = [set(1), set(2, { reps: 3, restTimeSec: 60 }), set(3, { reps: 5, restTimeSec: 180 })]
    const program = log('2026-06-02', 'Bench', { effortVsPlan: 0, effortSource: 'tapped' }, short)
    const freestyle = log('2026-06-03', 'Bench', { programSessionId: null, effortVsPlan: 1, effortSource: 'tapped' },
      [set(1, { reps: 1 }), set(2, { reps: 1, restTimeSec: 10 })], null as unknown as string)
    const alone = readPlanProgress(input([program])).adherence
    const both = readPlanProgress(input([program, freestyle])).adherence
    expect(both.repsHitShare).toBe(alone.repsHitShare)
    expect(both.restKeptShare).toBe(alone.restKeptShare)
    expect(both.effortByWeek).toEqual(alone.effortByWeek)
    expect(both.sessions).toEqual(alone.sessions)
  })

  it('no planned set, no measured rest: those shares are null, not zero', () => {
    const free = [set(1, { plannedReps: null, plannedWeightKg: null, plannedPct: null, restTimeSec: null, plannedRestSec: null })]
    const a = readPlanProgress(input([log('2026-06-02', 'Bench', {}, free)])).adherence
    expect(a.repsHitShare).toBeNull()
    expect(a.restKeptShare).toBeNull()
  })

  it('the effort answers per week count what was tapped and nothing else', () => {
    const tapped = (day: string, vs: number) => log(day, 'Bench', { effortVsPlan: vs, effortSource: 'tapped' })
    const a = readPlanProgress(input([
      tapped('2026-06-02', 1), tapped('2026-06-04', 0), tapped('2026-06-09', -1),
      log('2026-06-10', 'Bench', { effortVsPlan: 1, effortSource: 'default' }),
    ])).adherence
    expect(a.effortByWeek).toEqual([
      { weekStart: '2026-06-01', easier: 0, asExpected: 1, harder: 1 },
      { weekStart: '2026-06-08', easier: 1, asExpected: 0, harder: 0 },
    ])
  })
})

describe('lifts: planned against done, the status, and the estimate', () => {
  const now = at('2026-06-17T10:00:00')
  const view = programPhaseView(row('accumulation'), [done('2026-06-02')], TZ, now, SET_4321)
  const run = (logs: SessionReadLog[], over: Partial<Parameters<typeof readPlanProgress>[0]> = {}) =>
    readPlanProgress({ view, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH, ROW, CURL], logs, ...over })

  it('primary and secondary by default; accessories on request', () => {
    const logs = [log('2026-06-02', 'Bench'), log('2026-06-02', 'Row'), log('2026-06-02', 'Curl')]
    expect(run(logs).lifts.map(l => l.exerciseName)).toEqual(['Bench', 'Row'])
    expect(run(logs, { includeAccessories: true }).lifts.map(l => l.exerciseName)).toEqual(['Bench', 'Row', 'Curl'])
  })

  it('a lift that met its plan is on plan, with planned and done as load × reps', () => {
    const [bench] = run([log('2026-06-02', 'Bench')]).lifts
    expect(bench.status).toBe('on-plan')
    expect(bench.sessions).toEqual([expect.objectContaining({
      day: '2026-06-02', planned: { kg: 100, reps: 5 }, done: { kg: 100, reps: 5 }, repShare: 1, against: 'met',
    })])
  })

  it('a lift behind: clear missed reps on full rest read as behind, and the session is "short"', () => {
    const missed = [set(1), set(2, { reps: 3 }), set(3, { reps: 3 })]
    const [bench] = run([log('2026-06-02', 'Bench', {}, missed)]).lifts
    expect(bench.status).toBe('behind')
    expect(bench.verdict).toBe('reduce')
    expect(bench.sessions[0]).toMatchObject({ against: 'short', planned: { kg: 100, reps: 5 }, done: { kg: 100, reps: 5 } })
    expect(bench.sessions[0].repShare).toBeCloseTo(11 / 15)
  })

  it('a lift holding: a rep short on one set with the weight held', () => {
    const small = [set(1), set(2), set(3, { reps: 4 })]
    expect(run([log('2026-06-02', 'Bench', {}, small)]).lifts[0].status).toBe('holding')
  })

  it('keeps the last four sessions of the lift in the phase, oldest first', () => {
    const days = ['2026-06-02', '2026-06-04', '2026-06-09', '2026-06-11', '2026-06-16']
    const [bench] = run(days.map(d => log(d, 'Bench'))).lifts
    expect(PLAN_PROGRESS_LAST_SESSIONS).toBe(4)
    expect(bench.sessions.map(s => s.day)).toEqual(days.slice(1))
  })

  it('a session with nothing to compare says why, and never judges the lift', () => {
    const slip = log('2026-06-02', 'Bench', { session: { ...log('2026-06-02', 'x').session, wasOverride: true } })
    const [bench] = run([slip]).lifts
    expect(bench.sessions[0]).toMatchObject({ against: 'not_compared', notComparedWhy: 'override' })
    expect(bench.status).toBeNull()
  })

  it('the estimate through the phase, and its trend as the card reads it', () => {
    const [bench] = run([
      log('2026-05-28', 'Bench', { estimated1rm: 118 }), // before the phase: in neither the series nor the trend
      log('2026-06-02', 'Bench', { estimated1rm: 120 }),
      log('2026-06-09', 'Bench', { estimated1rm: 125 }),
    ]).lifts
    expect(bench.e1rm.points).toEqual([{ day: '2026-06-02', kg: 120 }, { day: '2026-06-09', kg: 125 }])
    expect(bench.e1rm).toMatchObject({ trend: 'up', changeKg: 5 })
  })

  it('a lift with one estimate has no trend, not "flat"', () => {
    expect(run([log('2026-06-02', 'Bench')]).lifts[0].e1rm).toMatchObject({ trend: null, changeKg: null })
  })

  it('a lift with no estimate has no trend either', () => {
    expect(run([log('2026-06-02', 'Bench', { estimated1rm: null })]).lifts[0].e1rm).toMatchObject({ points: [], trend: null, changeKg: null })
  })

  it('the trend reads within the phase: one estimate in the phase and one before it is no trend', () => {
    const [bench] = run([log('2026-05-28', 'Bench', { estimated1rm: 118 }), log('2026-06-02', 'Bench', { estimated1rm: 125 })]).lifts
    expect(bench.e1rm.points).toEqual([{ day: '2026-06-02', kg: 125 }])
    expect(bench.e1rm).toMatchObject({ trend: null, changeKg: null })
  })

  it('a lift never logged has empty rows and no status', () => {
    expect(run([]).lifts[0]).toMatchObject({ sessions: [], status: null, verdict: null, e1rm: { points: [], trend: null } })
  })
})

describe('what changes next time', () => {
  const now = at('2026-06-17T10:00:00')
  const view = programPhaseView(row('accumulation'), [done('2026-06-02')], TZ, now, SET_4321)
  const next = (logs: SessionReadLog[], bars: [string, number][]) =>
    readPlanProgress({ view, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH, ROW], logs, nextBars: new Map(bars) }).nextTime

  it('a lift that went up, with its reason', () => {
    const beat = [set(1), set(2), set(3, { reps: 7 })] // the last set beaten by 2
    const [bench] = next([log('2026-06-02', 'Bench', {}, beat)], [['Bench', 102.5]])
    expect(bench).toEqual({
      exerciseName: 'Bench', direction: 'up', fromKg: 100, toKg: 102.5, sets: null, reps: null, why: 'more_load', reason: 'You beat the plan, so the bar goes up',
    })
  })

  it('carries the stored plan\'s sets and reps beside the bar', () => {
    const beat = [set(1), set(2), set(3, { reps: 7 })]
    const [bench] = readPlanProgress({
      view, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs: [log('2026-06-02', 'Bench', {}, beat)],
      nextBars: new Map([['Bench', 102.5]]), nextSets: new Map([['Bench', { sets: 3, reps: 8 }]]),
    }).nextTime
    expect(bench).toMatchObject({ sets: 3, reps: 8, toKg: 102.5 })
  })

  it('a lift that holds, and one that comes down, each with the read\'s reason', () => {
    const small = [set(1), set(2), set(3, { reps: 4 })]
    const clear = [set(1), set(2, { reps: 3 }), set(3, { reps: 3 })]
    const out = next([log('2026-06-02', 'Bench', {}, small), log('2026-06-02', 'Row', {}, clear)], [['Bench', 100], ['Row', 95]])
    expect(out).toEqual([
      expect.objectContaining({ exerciseName: 'Bench', direction: 'hold', why: 'missed_reps', fromKg: 100, toKg: 100 }),
      expect.objectContaining({ exerciseName: 'Row', direction: 'down', why: 'missed_reps', fromKg: 100, toKg: 95 }),
    ])
  })

  it('a lift with no next bar, or no comparable last session, is left out', () => {
    expect(next([log('2026-06-02', 'Bench')], [])).toEqual([])
    expect(next([], [['Bench', 100]])).toEqual([])
  })

  it('#4258: a reason that disagrees with the bar is not shown (missed reps under a bar that went up)', () => {
    // The newest session read says missed reps (no rise earned), but the stored plan's bar went up anyway.
    const small = [set(1), set(2), set(3, { reps: 4 })]
    const [bench] = next([log('2026-06-02', 'Bench', {}, small)], [['Bench', 102.5]])
    expect(bench).toMatchObject({ direction: 'up', why: null, reason: 'The plan moves the bar up' })
    expect(bench.reason).not.toContain('does not go up')
  })

  it('#4258: "the bar goes up" is not said under a bar that held, and a hold with no agreeing reason is not listed', () => {
    const beat = [set(1), set(2), set(3, { reps: 7 })]
    const out = next([log('2026-06-02', 'Bench', {}, beat)], [['Bench', 100]])
    expect(out).toEqual([expect.objectContaining({ direction: 'hold', why: null, reason: 'The plan holds the bar' })])
  })

  it('#4258: a reason is shown only beside a bar that does what it says', () => {
    expect(reasonLine('more_load', 'hold')).toBe('The plan holds the bar')
    expect(reasonLine('missed_reps', 'up')).toBe('The plan moves the bar up')
    expect(reasonLine('missed_reps', 'down')).toContain('does not go up')
    expect(reasonLine('felt_hard', 'down')).toBe('The plan brings the bar down')
  })

  it('every reason has a line, and a direction with no reason has a plain one', () => {
    expect(reasonLine('short_rest', 'hold')).toContain('short rests')
    expect(reasonLine(null, 'up')).toBe('The plan moves the bar up')
  })
})

describe('it writes nothing and reads only what it is given', () => {
  it('does not change its inputs', () => {
    const now = at('2026-06-17T10:00:00')
    const view = programPhaseView(row('accumulation'), [done('2026-06-02')], TZ, now, SET_4321)
    const logs = [log('2026-06-02', 'Bench'), log('2026-06-09', 'Bench', { estimated1rm: 125 })]
    const before = structuredClone({ view, logs })
    readPlanProgress({ view, tz: TZ, now, sessionTypeIds: TYPES, lifts: [BENCH], logs, nextBars: new Map([['Bench', 100]]) })
    expect(structuredClone({ view, logs })).toEqual(before)
  })
})
