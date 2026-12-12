import { describe, it, expect } from 'vitest'
import { computeBarMetric, strengthDeltaText, strengthGroups, TREND_COLOR, gainTone } from '../strength-progress'
import type { ExerciseSummary } from '@/app/api/weights-summary/route'

function makeExercise(overrides: Partial<ExerciseSummary> = {}): ExerciseSummary {
  return {
    exercise: 'Bench Press',
    weight: null,
    date: null,
    sessionName: 'Push',
    estimated1rm: null,
    previousEstimated1rm: null,
    target80: null,
    personalRecord1rm: null,
    exerciseType: 'weighted',
    lastReps: null,
    maxReps: null,
    ...overrides,
  }
}

describe('computeBarMetric — mode "latest"', () => {
  it('computes pct against the max and labels with the 1RM max', () => {
    const ex = makeExercise({ estimated1rm: 96, personalRecord1rm: 98 })
    const metric = computeBarMetric(ex, 'latest')
    expect(metric).not.toBeNull()
    expect(metric!.pct).toBeCloseTo((96 / 98) * 100, 5)
    expect(metric!.label).toBe('98 kg')
    expect(metric!.color).toBe('#bf5fff')
  })

  it('uses gold when at or above 99.5% of PR', () => {
    const ex = makeExercise({ estimated1rm: 98, personalRecord1rm: 98 })
    const metric = computeBarMetric(ex, 'latest')
    expect(metric!.pct).toBe(100)
    expect(metric!.color).toBe('#fbbf24')
  })

  it('caps pct at 100 even if estimated1rm exceeds the stored PR', () => {
    const ex = makeExercise({ estimated1rm: 105, personalRecord1rm: 98 })
    const metric = computeBarMetric(ex, 'latest')
    expect(metric!.pct).toBe(100)
    expect(metric!.color).toBe('#fbbf24')
  })

  it('falls back to estimated1rm as the PR when personalRecord1rm is null', () => {
    const ex = makeExercise({ estimated1rm: 96, personalRecord1rm: null })
    const metric = computeBarMetric(ex, 'latest')
    expect(metric!.pct).toBe(100)
    expect(metric!.label).toBe('96 kg')
  })

  it('returns null when estimated1rm is null', () => {
    const ex = makeExercise({ estimated1rm: null, personalRecord1rm: 98 })
    expect(computeBarMetric(ex, 'latest')).toBeNull()
  })

  // PS-26. A deload stores `estimated_1rm = 0` on purpose. Read as a value it produced the exact
  // shape reported: a 0% bar and a delta equal to the lifter's ENTIRE previous 1RM, in red.
  // `/api/weights-summary` no longer publishes the sentinel, so this pins the module's own
  // defence — a regression upstream must degrade to a hidden row, never to an invented loss.
  it('treats a deload sentinel of 0 as absent, not as a total collapse', () => {
    const ex = makeExercise({ estimated1rm: 0, previousEstimated1rm: 97, personalRecord1rm: 98 })
    expect(computeBarMetric(ex, 'latest')).toBeNull()
  })

  it('and the pre-fix behaviour is what that replaces — 97 kg of invented loss', () => {
    // Asserting the delta rather than only the null keeps the size of the defect visible: without
    // the guard this row reads "−97 kg" beside an empty bar, which is why it was reported.
    const ex = makeExercise({ estimated1rm: 0.0001, previousEstimated1rm: 97, personalRecord1rm: 98 })
    const metric = computeBarMetric(ex, 'latest')
    expect(metric!.trend).toBe('down')
    expect(metric!.delta).toBe(97)
    expect(metric!.pct).toBeCloseTo(0, 3)
  })
})

describe('computeBarMetric — mode "working", weighted exercises', () => {
  it('bar compares last working weight against the 1RM max; label shows the best 1RM', () => {
    const ex = makeExercise({ weight: 92.5, personalRecord1rm: 98, estimated1rm: 96 })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBeCloseTo((92.5 / 98) * 100, 5)
    expect(metric!.label).toBe('98 kg')
    expect(metric!.color).toBe('#bf5fff')
  })

  it('returns null when no working weight has been logged', () => {
    const ex = makeExercise({ weight: null, personalRecord1rm: 98 })
    expect(computeBarMetric(ex, 'working')).toBeNull()
  })

  it('treats a missing PR as 100%', () => {
    const ex = makeExercise({ weight: 60, personalRecord1rm: null })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBe(100)
    expect(metric!.color).toBe('#fbbf24')
  })

  it('caps pct at 100 when weight exceeds PR', () => {
    const ex = makeExercise({ weight: 110, personalRecord1rm: 98 })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBe(100)
  })
})

describe('computeBarMetric — mode "working", bodyweight exercises', () => {
  it('bar compares last reps against all-time max reps; label shows the max reps', () => {
    const ex = makeExercise({
      exercise: 'Pull-Up',
      exerciseType: 'bodyweight',
      lastReps: 10,
      maxReps: 12,
    })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBeCloseTo((10 / 12) * 100, 5)
    expect(metric!.label).toBe('12 reps')
    expect(metric!.color).toBe('#bf5fff')
  })

  it('uses gold when lastReps meets maxReps', () => {
    const ex = makeExercise({ exerciseType: 'bodyweight', lastReps: 12, maxReps: 12 })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBe(100)
    expect(metric!.color).toBe('#fbbf24')
  })

  it('caps pct at 100 when lastReps exceeds maxReps', () => {
    const ex = makeExercise({ exerciseType: 'bodyweight', lastReps: 15, maxReps: 12 })
    const metric = computeBarMetric(ex, 'working')
    expect(metric!.pct).toBe(100)
  })

  it('returns null when lastReps is null', () => {
    const ex = makeExercise({ exerciseType: 'bodyweight', lastReps: null, maxReps: 12 })
    expect(computeBarMetric(ex, 'working')).toBeNull()
  })

  it('returns null when maxReps is null', () => {
    const ex = makeExercise({ exerciseType: 'bodyweight', lastReps: 10, maxReps: null })
    expect(computeBarMetric(ex, 'working')).toBeNull()
  })
})

// The delta beside a bar is one helper for both apps. `legacyDelta` is the inline formatting the
// web card used before it moved, kept here so the move is shown to change nothing.
describe('strengthDeltaText', () => {
  const legacyDelta = (m: { trend: 'up' | 'down' | 'same' | null; delta: number | null; deltaUnit: 'RM' | 'kg' }) =>
    m.trend != null && m.trend !== 'same' && m.delta != null
      ? `${m.trend === 'up' ? '+' : '-'}${m.delta}${m.deltaUnit === 'RM' ? ' rep' + (m.delta === 1 ? '' : 's') : ' kg'}`
      : null

  it('reads reps for a bodyweight exercise and kilograms for a loaded one', () => {
    expect(strengthDeltaText({ trend: 'up', delta: 3, deltaUnit: 'RM' })).toBe('+3 reps')
    expect(strengthDeltaText({ trend: 'down', delta: 1, deltaUnit: 'RM' })).toBe('-1 rep')
    expect(strengthDeltaText({ trend: 'down', delta: 2.5, deltaUnit: 'kg' })).toBe('-2.5 kg')
  })

  it('is null when nothing changed or there is nothing to compare', () => {
    expect(strengthDeltaText({ trend: 'same', delta: 0, deltaUnit: 'kg' })).toBeNull()
    expect(strengthDeltaText({ trend: null, delta: null, deltaUnit: 'kg' })).toBeNull()
    expect(strengthDeltaText({ trend: 'up', delta: null, deltaUnit: 'kg' })).toBeNull()
  })

  it('matches the web card\'s old inline text for every trend, unit and size', () => {
    for (const trend of ['up', 'down', 'same', null] as const)
      for (const deltaUnit of ['RM', 'kg'] as const)
        for (const delta of [null, 0, 0.5, 1, 1.5, 2, 10]) {
          expect(strengthDeltaText({ trend, delta, deltaUnit })).toBe(legacyDelta({ trend, delta, deltaUnit }))
        }
  })

  it('reads the good and bad band tokens for the two trends (#2148)', () => {
    expect(TREND_COLOR).toEqual({ up: 'var(--accent-green)', down: 'var(--destructive)' })
  })
})

describe('strengthGroups', () => {
  const lift = (exercise: string, sessionName: string, extra = {}) => ({
    exercise,
    sessionName,
    estimated1rm: 100 as number | null,
    previousEstimated1rm: 90 as number | null,
    personalRecord1rm: 100 as number | null,
    weight: 80 as number | null,
    exerciseType: 'weighted' as const,
    lastReps: null,
    maxReps: null,
    ...extra,
  })
  const exercises = [
    lift('Squat', 'Legs', { estimated1rm: null }),
    lift('Bench', 'Push'),
    lift('Press', 'Push', { weight: null }),
    lift('Row', 'Pull', { weight: null }),
  ]

  it('drops rows without a 1RM and sessions left with no row', () => {
    const names = (mode: 'working' | 'latest') =>
      strengthGroups(exercises, mode).map(g => [g.session, g.rows.map(r => r.exercise.exercise)])
    expect(names('working')).toEqual([['Push', ['Bench']]])
    expect(names('latest')).toEqual([['Push', ['Bench', 'Press']], ['Pull', ['Row']]])
  })

  // The web card used to group inline; this is that loop, kept to show its output is unchanged.
  it('matches the web card\'s former inline grouping', () => {
    for (const mode of ['working', 'latest'] as const) {
      const withData = exercises.filter(e => e.estimated1rm != null)
      const order: string[] = []
      const by = new Map<string, typeof withData>()
      for (const e of withData) {
        if (!by.has(e.sessionName)) { by.set(e.sessionName, []); order.push(e.sessionName) }
        by.get(e.sessionName)!.push(e)
      }
      const old = order
        .map(s => [s, by.get(s)!.flatMap(e => { const m = computeBarMetric(e, mode); return m ? [{ exercise: e, metric: m }] : [] })] as const)
        .filter(([, rows]) => rows.length > 0)
        .map(([session, rows]) => ({ session, rows }))
      expect(strengthGroups(withData, mode)).toEqual(old)
    }
  })
})

describe('gainTone', () => {
  it('reads a gain as up, down or flat, and nothing when there is none', () => {
    expect([12, -3, 0, null, undefined].map(gainTone)).toEqual(['up', 'down', 'flat', null, null])
  })
})

describe('computeBarMetric — bodyweight rep label (#4591)', () => {
  const label = (maxReps: number) =>
    computeBarMetric(makeExercise({ exerciseType: 'bodyweight', lastReps: 1, maxReps }), 'working')!.label
  it('is singular for one rep and plural otherwise', () => {
    expect(label(1)).toBe('1 rep')
    expect(label(2)).toBe('2 reps')
  })
})
