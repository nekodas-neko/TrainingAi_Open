import { describe, it, expect } from 'vitest'
import { build1RmTargets, buildWeekSchedule } from '@/lib/ai-chat/context'
import type { WorkoutSession } from '@trainingai/shared/types'

function ws(startedAt: string, exercises: { name: string; orm: number | null }[]): WorkoutSession {
  return {
    id: 'x', sessionName: 'Push', startedAt: new Date(startedAt),
    exercises: exercises.map(e => ({
      exerciseName: e.name, estimated1rm: e.orm, sets: [], volume: null, loggedAt: new Date(startedAt),
    })),
  } as unknown as WorkoutSession
}

describe('build1RmTargets', () => {
  it('uses the most recent est 1RM per exercise and rounds targets to 0.25kg', () => {
    const out = build1RmTargets([
      ws('2026-06-01T10:00:00Z', [{ name: 'Bench Press', orm: 78 }]),
      ws('2026-06-20T10:00:00Z', [{ name: 'Bench Press', orm: 80 }]),
    ])
    expect(out).toContain('Bench Press: est 1RM 80kg → target working weight 64kg')
    expect(out).toContain('quote, never recompute')
  })
  it('skips null/zero estimates and handles empty history', () => {
    expect(build1RmTargets([ws('2026-06-01T10:00:00Z', [{ name: 'Plank', orm: null }])]))
      .toContain('(no 1RM estimates yet)')
  })
})

describe('buildWeekSchedule', () => {
  // '2026-07-05' is a Sunday. date-fns' 'e' token is locale-dependent (en-US
  // starts the week on Sunday), which made the week collapse to a single day
  // every Sunday. This locks in the 'i' (ISO, locale-independent) fix.
  it('shows the full Mon–Sun span on a Sunday, not just today', () => {
    const out = buildWeekSchedule(
      [ws('2026-07-05T10:00:00Z', [{ name: 'Barbell Deadlift', orm: 145 }])],
      'Australia/Brisbane', '2026-07-05',
    )
    const lines = out.split('\n')
    // header + Mon..Sun = 8 lines
    expect(lines).toHaveLength(8)
    expect(out).toContain('2026/06/29 Mon: rest (nothing logged)')
    expect(out).toContain('2026/07/05 Sun (today): Push — COMPLETED')
  })

  it('marks a day with a logged session as COMPLETED, including today', () => {
    const out = buildWeekSchedule(
      [ws('2026-07-01T10:00:00Z', [{ name: 'Barbell Deadlift', orm: 145 }])],
      'Australia/Brisbane', '2026-07-01',
    )
    expect(out).toContain('(today): Push — COMPLETED')
  })

  it('marks a day with no logged session as rest, not as unfinished', () => {
    const out = buildWeekSchedule([], 'Australia/Brisbane', '2026-07-01')
    expect(out).toContain('(today): rest (nothing logged)')
  })
})

describe('buildWeekSchedule counts back in local days (#4256)', () => {
  // Cairo's clocks went forward at midnight on Friday 24 Apr 2026, inside the Mon–Sun week. Stepping
  // 24 h back from Sunday's midnight put Monday at 23:00 on the Sunday before, so it was labelled
  // "Sun" and the week listed the wrong days.
  it('labels a week that holds a clock change Mon to Sun, once each', () => {
    const out = buildWeekSchedule([], 'Africa/Cairo', '2026-04-26')
    expect(out.split('\n').slice(1).map(l => l.slice(0, 14))).toEqual([
      '2026/04/20 Mon', '2026/04/21 Tue', '2026/04/22 Wed', '2026/04/23 Thu',
      '2026/04/24 Fri', '2026/04/25 Sat', '2026/04/26 Sun',
    ])
  })

  it('does not move for Brisbane', () => {
    const out = buildWeekSchedule([], 'Australia/Brisbane', '2026-04-26')
    expect(out.split('\n')[1].slice(0, 14)).toBe('2026/04/20 Mon')
  })
})
