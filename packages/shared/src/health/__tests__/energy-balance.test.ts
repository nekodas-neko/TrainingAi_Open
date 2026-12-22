import { describe, it, expect } from 'vitest'
import { energyBalanceByDay } from '@trainingai/shared/health/energy-balance'
import { median as medianOf } from '@trainingai/shared/stats'

describe('energyBalanceByDay', () => {
  it('maps date -> (intake - activeCalories) for complete days', () => {
    const map = energyBalanceByDay([
      { date: '2026-07-01', intakeKcal: 2500, activeCalories: 400, loggingComplete: true },
    ])
    expect(map.get('2026-07-01')).toBe(2100)
  })

  it('skips a day with no active kcal rather than reading it as 0', () => {
    const map = energyBalanceByDay([
      { date: '2026-07-02', intakeKcal: 2000, activeCalories: undefined, loggingComplete: true },
      { date: '2026-07-03', intakeKcal: 2000, activeCalories: null, loggingComplete: true },
      { date: '2026-07-04', intakeKcal: 2000, activeCalories: 0, loggingComplete: true },
    ])
    expect(map.size).toBe(0)
  })

  it('skips a day whose food logging is not marked complete', () => {
    const map = energyBalanceByDay([
      { date: '2026-07-05', intakeKcal: 600, activeCalories: 400, loggingComplete: false },
    ])
    expect(map.has('2026-07-05')).toBe(false)
  })

  it('skips a day with no intake', () => {
    const map = energyBalanceByDay([
      { date: '2026-07-06', intakeKcal: null, activeCalories: 300, loggingComplete: true },
    ])
    expect(map.has('2026-07-06')).toBe(false)
  })
})

describe('medianOf', () => {
  it('returns the median of an odd-length list', () => {
    expect(medianOf([2100, 2000, 2600])).toBe(2100)
  })
  it('averages the two middle values for an even-length list', () => {
    expect(medianOf([2000, 2100, 2200, 2600])).toBe(2150)
  })
  it('returns null for an empty list', () => {
    expect(medianOf([])).toBe(null)
  })
})
