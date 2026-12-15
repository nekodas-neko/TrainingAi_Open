import { describe, it, expect } from 'vitest'
import type { ExerciseLog, SetLog, WorkoutSession } from '@trainingai/shared/types/log'
import { sessionTimeRollup } from '../session-time-rollup'

const TZ = 'Australia/Brisbane'
const MIN = 60_000

type SetSpec = Partial<SetLog> & { rest?: number | null; time?: number | null }
const set = (n: number, s: SetSpec = {}): SetLog => ({
  id: `s${n}-${Math.random()}`, exerciseLogId: 'e', setNumber: n, weightKg: 60, reps: 8, useFor1rm: true,
  setTimeSec: s.time === null ? undefined : s.time ?? 40,
  restTimeSec: s.rest === null ? undefined : s.rest ?? 120,
  plannedRestSec: s.plannedRestSec,
})
const lift = (name: string, sets: SetSpec[], extra: Partial<ExerciseLog> = {}): ExerciseLog => ({
  id: `${name}-${Math.random()}`, workoutSessionId: 'w', exerciseName: name, muscleGroups: [], loggedAt: new Date(0),
  sets: sets.map((s, i) => set(i + 1, s)), interExerciseRestSec: 90, ...extra,
})
let n = 0
const session = (startedAt: string, minutes: number, exercises: ExerciseLog[], extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: `w${++n}`, userId: 'u', sessionName: 'Made-up day', startedAt: new Date(startedAt),
  completedAt: new Date(new Date(startedAt).getTime() + minutes * MIN), exercises, isEarlyDeload: false, wasOverride: false, ...extra,
})
const threeSets = (rest = 120, planned?: number): SetSpec[] => [0, 1, 2].map(() => ({ time: 40, rest, plannedRestSec: planned }))
const noStyles = new Map<string, number>()

describe('sessionTimeRollup (#4767)', () => {
  it('splits a session into under load, between sets, between exercises and the rest, in minutes', () => {
    // 2 lifts x 3 sets: 6 x 40 s under load = 4 min; 6 x 120 s of rest = 12 min; 2 x 90 s between exercises = 3 min; 60 min total.
    const w = session('2026-12-01T00:00:00Z', 60, [lift('Squat', threeSets()), lift('Row', threeSets())])
    const r = sessionTimeRollup([w], noStyles, TZ, 20)
    expect(r.sessions).toEqual([{
      date: '2026-12-01', startedAt: '2026-12-01T00:00:00.000Z', totalMin: 60, loadMin: 4, restMin: 12, betweenMin: 3, otherMin: 41,
    }])
    expect([r.considered, r.runaway]).toEqual([1, 0])
  })

  it('takes a pause off the total, so it is not counted as other time', () => {
    const w = session('2026-12-01T00:00:00Z', 60, [lift('Squat', threeSets())], { pausedSec: 600 })
    expect(sessionTimeRollup([w], noStyles, TZ, 20).sessions[0].totalMin).toBe(50)
  })

  it('leaves out and counts a session with a runaway set or rest timer', () => {
    const ok = session('2026-12-02T00:00:00Z', 60, [lift('Squat', threeSets())])
    const setRunaway = session('2026-12-03T00:00:00Z', 60, [lift('Squat', [{ time: 700, rest: 100 }])])
    const restRunaway = session('2026-12-04T00:00:00Z', 60, [lift('Squat', [{ time: 40, rest: 1000 }])])
    const r = sessionTimeRollup([ok, setRunaway, restRunaway], noStyles, TZ, 20)
    expect(r.sessions.map(s => s.date)).toEqual(['2026-12-02'])
    expect([r.considered, r.runaway]).toEqual([3, 2])
    // The runaway rest never reaches a lift's median.
    expect(r.lifts[0].restSets).toBe(3)
    expect(r.lifts[0].medianRestSec).toBe(120)
  })

  it('takes the latest sessions, skips unfinished, empty and under-two-minute ones', () => {
    const rows = [
      session('2026-12-01T00:00:00Z', 50, [lift('Squat', threeSets())]),
      session('2026-12-02T00:00:00Z', 50, [lift('Squat', threeSets())]),
      session('2026-12-03T00:00:00Z', 50, [lift('Squat', threeSets())]),
      session('2026-12-04T00:00:00Z', 1, [lift('Squat', threeSets())]),
      session('2026-12-05T00:00:00Z', 50, []),
      { ...session('2026-12-06T00:00:00Z', 50, [lift('Squat', threeSets())]), completedAt: undefined },
    ]
    const r = sessionTimeRollup(rows, noStyles, TZ, 2)
    expect(r.sessions.map(s => s.date)).toEqual(['2026-12-03', '2026-12-02'])
    expect(r.considered).toBe(2)
  })

  it('reads the day in the person’s zone: 23:30 on the 1st in Brisbane is 13:30Z', () => {
    const w = session('2026-12-01T13:30:00Z', 60, [lift('Squat', threeSets())])
    expect(sessionTimeRollup([w], noStyles, TZ, 20).sessions[0].date).toBe('2026-12-01')
    expect(sessionTimeRollup([w], noStyles, 'Pacific/Auckland', 20).sessions[0].date).toBe('2026-12-02')
  })

  it('gives each lift’s median rest beside its planned rest: the logged snapshot first, the live style only without one', () => {
    const styles = new Map([['st:1', 150], ['st:2', 150], ['st:3', 150]])
    const w = session('2026-12-01T00:00:00Z', 60, [
      lift('Squat', threeSets(100, 180)),
      lift('Row', threeSets(60), { styleId: 'st' }),
      lift('Curl', threeSets(45)),
    ])
    const r = sessionTimeRollup([w], styles, TZ, 20)
    const by = Object.fromEntries(r.lifts.map(l => [l.exerciseName, l]))
    expect(by.Squat).toMatchObject({ restSets: 3, medianRestSec: 100, plannedSets: 3, medianPlannedSec: 180 })
    expect(by.Row).toMatchObject({ medianRestSec: 60, plannedSets: 3, medianPlannedSec: 150 })
    expect(by.Curl).toMatchObject({ medianRestSec: 45, plannedSets: 0, medianPlannedSec: null })
  })

  it('has nothing for an empty history and keeps at most twelve lifts', () => {
    expect(sessionTimeRollup([], noStyles, TZ, 20)).toEqual({ sessions: [], lifts: [], considered: 0, runaway: 0 })
    const many = Array.from({ length: 15 }, (_, i) => lift(`Lift ${String(i).padStart(2, '0')}`, threeSets()))
    const r = sessionTimeRollup([session('2026-12-01T00:00:00Z', 90, many)], noStyles, TZ, 20)
    expect(r.lifts).toHaveLength(12)
  })

  it('returns no set rows or ids', () => {
    const w = session('2026-12-01T00:00:00Z', 60, [lift('Squat', threeSets())])
    const text = JSON.stringify(sessionTimeRollup([w], noStyles, TZ, 20))
    expect(text).not.toMatch(/"id"|setNumber|weightKg|workoutSessionId/)
  })
})
