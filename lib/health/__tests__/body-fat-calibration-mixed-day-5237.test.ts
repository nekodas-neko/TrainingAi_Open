// #5237: a day can hold the weight of one reading beside the composition of a heavier one. The
// calibration recovers the height a stored BMR was worked out at, so it needs that reading's weight.
import { describe, it, expect } from 'vitest'
import { buildBodyFatCalibration } from '../body-fat-calibration-build'
import { computeBodyComposition } from '@/lib/scale-ble/composition'

const profile = { heightCm: 175, dateOfBirth: '1986-01-15', sex: 'male' }
const composition = computeBodyComposition({ weightKg: 81.4, impedanceOhms: 500, heightCm: 175, ageYears: 40, sex: 'male' })
const offsetFor = (dayWeightKg: number) => buildBodyFatCalibration({
  scans: [{ scannedOn: '2026-03-10', pctFat: 25 }],
  readings: [{
    date: '2026-03-10', source: 'scale_ble', weightKg: dayWeightKg,
    bodyFatPct: composition.bodyFatPct, bmrKcal: composition.bmrKcal, fatFreeMassKg: composition.fatFreeMassKg,
  }],
  profile, source: 'scale_ble',
})?.offsetPct

describe('body-fat calibration on a day with two readings (#5237)', () => {
  it('is the same whether the day weight came from that reading or from a lighter one', () => {
    expect(offsetFor(81.4)).toBeDefined()
    expect(offsetFor(80.0)).toBe(offsetFor(81.4))
  })
})
