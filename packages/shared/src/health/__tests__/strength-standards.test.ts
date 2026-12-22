import { describe, it, expect } from 'vitest'
import {
  STRENGTH_LEVELS,
  STRENGTH_LIFTS,
  STRENGTH_STANDARDS,
  standardsSex,
  strengthLevel,
  strengthLiftForName,
} from '@trainingai/shared/health/strength-standards'

describe('strengthLevel', () => {
  // Made-up body weight; the multiples are the published ones.
  const bw = 80
  const bench = STRENGTH_STANDARDS['bench-press'].male // 0.5, 1.0, 1.25, 1.5, 2.0

  it('a lift exactly at a threshold has that level; just under has the one below', () => {
    bench.forEach((ratio, index) => {
      expect(strengthLevel('bench-press', 'male', ratio * bw, bw)?.level).toBe(STRENGTH_LEVELS[index])
      const justUnder = strengthLevel('bench-press', 'male', ratio * bw - 0.01, bw)
      expect(justUnder?.level ?? null).toBe(index === 0 ? null : STRENGTH_LEVELS[index - 1])
    })
  })

  it('above Elite stays Elite with no next level', () => {
    const result = strengthLevel('bench-press', 'male', 3 * bw, bw)
    expect(result?.level).toBe('Elite')
    expect(result?.next).toBeNull()
  })

  it('under Beginner has no level yet and a bar toward Beginner', () => {
    const result = strengthLevel('bench-press', 'male', 0.25 * bw, bw)
    expect(result?.level).toBeNull()
    expect(result?.next?.level).toBe('Beginner')
    expect(result?.next?.progress).toBeCloseTo(0.5)
    expect(result?.next?.targetKg).toBeCloseTo(0.5 * bw)
  })

  it('the bar is the way from the level reached to the next', () => {
    // Halfway between Novice (1.0) and Intermediate (1.25).
    const result = strengthLevel('bench-press', 'male', 1.125 * bw, bw)
    expect(result?.level).toBe('Novice')
    expect(result?.next?.level).toBe('Intermediate')
    expect(result?.next?.progress).toBeCloseTo(0.5)
    expect(result?.next?.targetKg).toBeCloseTo(1.25 * bw)
  })

  it('the women’s table is its own', () => {
    expect(strengthLevel('bench-press', 'female', 0.5 * bw, bw)?.level).toBe('Novice')
    expect(strengthLevel('bench-press', 'male', 0.5 * bw, bw)?.level).toBe('Beginner')
  })

  it('an unknown lift, or a missing lift or body weight, is no level', () => {
    expect(strengthLevel(null, 'male', 100, bw)).toBeNull()
    expect(strengthLevel('bench-press', 'male', 0, bw)).toBeNull()
    expect(strengthLevel('bench-press', 'male', 100, 0)).toBeNull()
    expect(strengthLevel('bench-press', 'male', Number.NaN, bw)).toBeNull()
    expect(strengthLevel('bench-press', 'male', 100, Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('every table rises with the level, for both sexes', () => {
    for (const lift of STRENGTH_LIFTS) {
      for (const sex of ['male', 'female'] as const) {
        const ratios = STRENGTH_STANDARDS[lift][sex]
        ratios.slice(1).forEach((value, index) => expect(value).toBeGreaterThan(ratios[index]))
      }
    }
  })
})

describe('strengthLiftForName', () => {
  it('matches a main lift by its whole name only', () => {
    expect(strengthLiftForName('Bench Press')).toBe('bench-press')
    expect(strengthLiftForName('  barbell   back squat ')).toBe('squat')
    expect(strengthLiftForName('Deadlift')).toBe('deadlift')
    expect(strengthLiftForName('Overhead Press')).toBe('overhead-press')
    expect(strengthLiftForName('Bent Over Row')).toBe('barbell-row')
  })

  it('a variation is a different lift and has no standard', () => {
    for (const name of ['Front Barbell Squat', 'Romanian Deadlift', 'Incline Bench Press', 'Dumbbell Overhead Press', 'Pull-up', '']) {
      expect(strengthLiftForName(name)).toBeNull()
    }
  })
})

describe('standardsSex', () => {
  it('uses the account’s sex when it is male or female, else the phone’s answer, else none', () => {
    expect(standardsSex('female', 'male')).toBe('female')
    expect(standardsSex('other', 'male')).toBe('male')
    expect(standardsSex(null, 'female')).toBe('female')
    expect(standardsSex(null, null)).toBeNull()
    expect(standardsSex('other', 'whatever')).toBeNull()
  })
})
