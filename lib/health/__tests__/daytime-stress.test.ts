import { describe, it, expect } from 'vitest'

import { dhrvFeatures, buildDaytimeStressSeriesFromModel, daytimeStressLevel, type DhrvBaselines } from '../daytime-stress'
import type { DaytimeHrvModel } from '@trainingai/shared/health/daytime-hrv-model'
import { hasRealConstants } from '@/lib/oura-models/__fixtures__/real-constants'

// Guarded per block rather than per file: the null-input cases, the [−1,1] bound, the D5
// own-model sibling and the whole `summarizeStressDay` aggregation are independent of the
// vendor's scaling table, and stay in CI. What needs the real table is the dhrv magnitudes, the
// scaled-level values, and the calm-vs-stressed ordering the table decides.
const itVendor = it.skipIf(!hasRealConstants())

describe('daytimeStressLevel — Oura stress rule pinned to the .pt', () => {
  // (dhrv, dhrv_baseline, night_hrv_baseline) → scaled level [−1,1], from the .pt forward.
  const cases: [number, number, number, number][] = [
    [45, 45, 50, 0.0],
    [40, 45, 50, -0.2315],
    [55, 45, 50, 0.3676],
    [20, 45, 50, -0.9383],
    [40, 45, 35, -0.2841],
    [40, 45, 80, -0.1894],
    [70, 45, 50, 0.7794],
  ]
  itVendor.each(cases)('dhrv %i, base %i, nb %i → %f', (dhrv, base, nb, expected) => {
    expect(daytimeStressLevel(dhrv, base, nb)).toBeCloseTo(expected, 3)
  })
  it('is bounded to [−1, 1]', () => {
    expect(daytimeStressLevel(0, 45, 50)).toBeGreaterThanOrEqual(-1)
    expect(daytimeStressLevel(200, 45, 50)).toBeLessThanOrEqual(1)
  })
})

describe('buildDaytimeStressSeriesFromModel — D5 own-model sibling', () => {
  const b: DhrvBaselines = { dhrvBaseline: 45, hrBaseline: 60, tempBaseline: 33.5 }
  const model: DaytimeHrvModel = { intercept: 4.5, hrCoef: -0.02, tempCoef: 0, residualStd: 0.1, nSamples: 100 }
  const H = 3_600_000

  it('returns [] with no data', () => {
    expect(buildDaytimeStressSeriesFromModel([], [], [], model, b, 0, H, [])).toEqual([])
  })

  it('scores a resting bucket and skips an active (high-MET) one', () => {
    const temp = [{ tsMs: 5 * 60_000, valueC: 33.5 }, { tsMs: 35 * 60_000, valueC: 33.5 }]
    const met = [{ tsMs: 5 * 60_000, value: 1.1 }, { tsMs: 35 * 60_000, value: 3.0 }] // 2nd bucket active
    const hr = [{ tsMs: 5 * 60_000, bpm: 58 }, { tsMs: 35 * 60_000, bpm: 90 }]
    const series = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, H, [])
    expect(series.length).toBe(1)
    expect(series[0].t).toBe(15 * 60_000) // first bucket's midpoint
  })

  it('skips a bucket missing any of hr/temp/met', () => {
    const temp = [{ tsMs: 5 * 60_000, valueC: 33.5 }]
    const met: { tsMs: number; value: number }[] = [] // no met data at all
    const hr = [{ tsMs: 5 * 60_000, bpm: 58 }]
    expect(buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, H, [])).toEqual([])
  })
})

describe('LA-112 — sleeping buckets reach neither the levels nor the baseline median', () => {
  const b: DhrvBaselines = { dhrvBaseline: 45, hrBaseline: 60, tempBaseline: 33.5 }
  const model: DaytimeHrvModel = { intercept: 4.5, hrCoef: -0.02, tempCoef: 0, residualStd: 0.1, nSamples: 100 }
  const DAY = 6 * 3_600_000
  const at = (min: number) => min * 60_000

  /** Six half-hour buckets. The first three are asleep at a low heart rate — which, `hrCoef` being
   *  negative, is exactly what makes their imputed dhrv HIGH and drags the day-median up. */
  const asleepThenAwake = () => {
    const mins = [5, 35, 65, 95, 125, 155]
    const bpm = [48, 47, 49, 70, 72, 71]
    return {
      temp: mins.map(m => ({ tsMs: at(m), valueC: 33.5 })),
      met: mins.map(m => ({ tsMs: at(m), value: 1.1 })),
      hr: mins.map((m, i) => ({ tsMs: at(m), bpm: bpm[i] })),
    }
  }
  const night = [{ sleepStart: new Date(0), sleepEnd: new Date(at(90)) }]


  it('drops the sleeping buckets from the series', () => {
    const { temp, met, hr } = asleepThenAwake()
    const series = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, night)
    expect(series.map(p => p.t)).toEqual([at(105), at(135), at(165)])
  })

  it('re-scores the WAKING buckets, because the median they are measured against moves', () => {
    // The whole point, and the half a summary-level filter would miss: with sleep left in, the
    // day-median dhrv is a sleeping value, so every waking bucket sits below it and reads stressed.
    const { temp, met, hr } = asleepThenAwake()
    const withSleep = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, [])
    const without = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, night)

    const waking = (s: typeof withSleep) => s.filter(p => p.t > at(90))
    expect(waking(withSleep).every(p => p.stressLevel < 0)).toBe(true)
    expect(waking(withSleep).map(p => p.stressLevel))
      .not.toEqual(waking(without).map(p => p.stressLevel))
    // Freed of the sleeping median, the waking buckets straddle their own.
    expect(waking(without).some(p => p.stressLevel >= 0)).toBe(true)
  })

  it('stops counting a restless night as daytime high stress', () => {
    // The other half, and the one measured in production: 28 of the owner's 140 high-stress buckets
    // were inside a recorded sleep session. A night at an elevated heart rate scores BELOW the day
    // median, so the sleeping buckets themselves cross STRESS_HIGH_LEVEL and are counted as daytime
    // stress. Deliberately extreme (a sleeping 100 bpm) because the level saturates: at 95 bpm the
    // same shape scores −0.187 and never reaches the −0.5 threshold at all.
    const mins = [5, 35, 65, 95, 125, 155]
    const bpm = [100, 100, 100, 45, 45, 45]
    const temp = mins.map(m => ({ tsMs: at(m), valueC: 33.5 }))
    const met = mins.map(m => ({ tsMs: at(m), value: 1.1 }))
    const hr = mins.map((m, i) => ({ tsMs: at(m), bpm: bpm[i] }))

    const before = summarizeStressDay(buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, []))
    const after = summarizeStressDay(buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, night))
    expect(before!.stressHighMinutes).toBeGreaterThan(0)
    expect(after!.stressHighMinutes).toBe(0)
  })

  it('leaves a day with no recorded sleep exactly as it was', () => {
    // The control. A change that simply lowered every level would pass the three above.
    const { temp, met, hr } = asleepThenAwake()
    const none = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY, [])
    const disjoint = buildDaytimeStressSeriesFromModel(temp, met, hr, model, b, 0, DAY,
      [{ sleepStart: new Date(at(600)), sleepEnd: new Date(at(700)) }])
    expect(disjoint).toEqual(none)
  })
})

describe('dhrvFeatures — Preprocessor assembly', () => {
  it('positional hr min/median/max + baseline ratios', () => {
    const b: DhrvBaselines = { dhrvBaseline: 45, hrBaseline: 60, tempBaseline: 33.5 }
    const f = dhrvFeatures([33.5, 33.5], [1.05, 1.05], [58, 60, 62], b)
    expect(f[0]).toBeCloseTo(60 / 60, 5) // hr_median = median/hrBaseline
    expect(f[1]).toBeCloseTo(58 / 60, 5) // hr_min
    expect(f[2]).toBeCloseTo(62 / 60, 5) // hr_max
    expect(f[8]).toBe(45) // dhrv_baseline raw
    expect(f[9]).toBe(60) // hr_baseline raw
  })
})

import { summarizeStressDay, STRESS_HIGH_LEVEL, STRESS_HIGH_DAY_THRESHOLD_MIN, type StressPoint } from '../daytime-stress'

describe('summarizeStressDay — day-level aggregation of the stress series', () => {
  const pt = (t: number, stressLevel: number): StressPoint => ({ t, dhrv: 40, stressLevel })

  it('returns null on an empty series (no signal → nothing persisted)', () => {
    expect(summarizeStressDay([])).toBeNull()
  })

  it('aggregates mean level and high/recovery minutes from 30-min buckets', () => {
    const series = [pt(0, -0.8), pt(1, -0.6), pt(2, 0.1), pt(3, 0.7)]
    const s = summarizeStressDay(series)
    expect(s).not.toBeNull()
    expect(s!.daytimeStressScaled).toBeCloseTo(-0.15, 2)
    expect(s!.stressHighMinutes).toBe(60)
    expect(s!.recoveryHighMinutes).toBe(30)
  })

  it('boundary buckets count (level exactly at the threshold is "high")', () => {
    const s = summarizeStressDay([pt(0, STRESS_HIGH_LEVEL)])
    expect(s!.stressHighMinutes).toBe(30)
  })

  it('respects a custom bucket size', () => {
    const s = summarizeStressDay([pt(0, -0.9)], 15 * 60_000)
    expect(s!.stressHighMinutes).toBe(15)
  })

  it('exports a sane deload-override day threshold', () => {
    expect(STRESS_HIGH_DAY_THRESHOLD_MIN).toBe(120)
  })
})
