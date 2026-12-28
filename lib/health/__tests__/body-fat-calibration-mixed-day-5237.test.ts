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

  // Body fat and fat-free mass are stored to one decimal, so on a day with one reading the weight they
  // give back can be off by more than 0.2 kg at high body fat. That day must not be restated.
  it('takes the day weight when the recovered one is within the stored figures\' rounding', () => {
    const heavy = computeBodyComposition({ weightKg: 130, impedanceOhms: 900, heightCm: 175, ageYears: 40, sex: 'male' })
    const offsets = [-0.22, 0, 0.22].map(gap => [-12, -8, -4, 0].map(scan => buildBodyFatCalibration({
      scans: [{ scannedOn: '2026-03-10', pctFat: heavy.bodyFatPct + scan }],
      readings: [{
        date: '2026-03-10', source: 'scale_ble', weightKg: 130, bodyFatPct: heavy.bodyFatPct, bmrKcal: heavy.bmrKcal,
        fatFreeMassKg: (130 + gap) * (1 - heavy.bodyFatPct / 100),
      }],
      profile: { ...profile, heightCm: 172 }, source: 'scale_ble',
    })?.offsetPct))
    expect(offsets[0]).toEqual(offsets[1])
    expect(offsets[2]).toEqual(offsets[1])
  })
})
