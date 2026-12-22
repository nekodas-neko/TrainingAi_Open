import { describe, it, expect } from 'vitest'
import { computeReadinessComposite, BASELINE_MIN_NIGHTS, READINESS_WEIGHTS } from '../readiness-composite'

const FULL_HISTORY = BASELINE_MIN_NIGHTS + 1

describe('computeReadinessComposite', () => {
  it('falls back to neutral for every baseline-relative contributor when history is cold', () => {
    const result = computeReadinessComposite({
      rhrZ: -2, hrvZ: 2, tempZ: 0, sleepBalanceZ: 1,
      previousNightScore: 80, activityBalanceScore: 60,
      nHistory: 3,
    })
    // `input: null` on a cold-baseline fallback is deliberate (Q-501): the z existed, but the score
    // was NOT computed from it, so recording it would make the row look re-derivable when it is not.
    // Q-278: the z EXISTED here (nHistory 3 is a cold baseline, not missing data), so the gap must
    // read `awaiting_baseline`. Reading `no_input` would be the collapse this field exists to undo.
    // #3778: the three centred contributors stand at their centre (75), temperature at its neutral 50.
    const cold = { score: 50, provisional: true, input: null, gap: 'awaiting_baseline' }
    const coldCentred = { ...cold, score: 75 }
    expect(result.contributors.restingHeartRate).toEqual(coldCentred)
    expect(result.contributors.hrvBalance).toEqual(coldCentred)
    expect(result.contributors.temperature).toEqual(cold)
    expect(result.contributors.sleepBalance).toEqual(coldCentred)
    // Non-baseline contributors are unaffected by cold history.
    expect(result.contributors.previousNight.provisional).toBe(false)
  })

  it('scores a lower resting HR than baseline as better (positive)', () => {
    const result = computeReadinessComposite({
      rhrZ: -1, hrvZ: null, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    expect(result.contributors.restingHeartRate.score).toBeGreaterThan(50)
    expect(result.contributors.restingHeartRate.provisional).toBe(false)
  })

  it('scores higher HRV than baseline as better (positive)', () => {
    const result = computeReadinessComposite({
      rhrZ: null, hrvZ: 1, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    expect(result.contributors.hrvBalance.score).toBeGreaterThan(50)
  })

  it('penalizes temperature deviation in either direction', () => {
    const hot = computeReadinessComposite({
      rhrZ: null, hrvZ: null, tempZ: 1.5, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    const cold = computeReadinessComposite({
      rhrZ: null, hrvZ: null, tempZ: -1.5, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    expect(hot.contributors.temperature.score).toBeLessThan(50)
    expect(cold.contributors.temperature.score).toBeLessThan(50)
  })

  it('recovery index is always neutral/provisional — no calibratable mapping', () => {
    const result = computeReadinessComposite({
      rhrZ: null, hrvZ: null, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    expect(result.contributors.recoveryIndex).toEqual({ score: 50, provisional: true, input: null, gap: 'no_input' })
  })

  it('keeps sub-scores inside [0, 100], and z-driven ones approach the rail without landing on it', () => {
    const result = computeReadinessComposite({
      rhrZ: -10, hrvZ: 10, tempZ: 0, sleepBalanceZ: null,
      previousNightScore: 500, activityBalanceScore: -500,
      nHistory: FULL_HISTORY,
    })
    // TN-60: a z-driven contributor no longer CLAMPS, it compresses. Even ±10σ stays a hair short
    // of the rail, which is the whole mechanism — a score sitting exactly on 100 is a score that
    // has stopped carrying information about how far past the edge the day was.
    for (const c of [result.contributors.restingHeartRate, result.contributors.hrvBalance]) {
      expect(c.score).toBeGreaterThan(95)
      expect(c.score).toBeLessThan(100)
    }
    // Plain (already-0-100) inputs are NOT z-driven and still hard-clamp — untouched by TN-60.
    expect(result.contributors.previousNight.score).toBe(100)
    expect(result.contributors.activityBalance.score).toBe(0)
  })

  // #3778 moved this invariant on purpose: the three centred contributors fall back to their centre,
  // 75, so an all-neutral day is 0.444 × 75 + 0.556 × 50 = 61, not 50.
  it('an all-neutral input composites to exactly 61', () => {
    // Two inputs waiting on their normals: the fewest that still give a composite (#4260).
    const result = computeReadinessComposite({
      rhrZ: 0, hrvZ: 0, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: 0,
    })
    expect(result.score).toBe(61)
  })

  // 2026-07-22 (W-D) moved the rail from ±2.5σ to ±1.5σ so a great day could reach a true 100.
  // TN-60 (2026-09-23) replaced the rail itself: ±1.5σ now scores 90, and the remaining 10 points
  // are spent giving the days BEYOND it their ordering back. That is the trade the owner chose —
  // 38% of hrvBalance days were sitting on a rail, with z from −1.63 to −4.37 all reading 0.
  // **The floor is the half TN-60 was actually filed about, so it gets its own case.** The entry's
  // measurement is of days scoring ZERO — hrvBalance z from −1.63 to −4.37, all rendered as 0. A
  // mutation run proved this was worth writing separately: deleting the lower tail outright, so the
  // floor hard-clips exactly as before, passed all 1004 tests in this package. Every case here
  // exercised the ceiling.
  // #3778: the lower half is stretched over 0–75, so −1.5σ scores 15 (it was 10 on the 50-centred scale).
  it('scores 15 at −1.5σ and keeps FALLING beyond it, instead of railing at 0', () => {
    const at = (z: number) => computeReadinessComposite({
      rhrZ: null, hrvZ: z, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    }).contributors.hrvBalance.score

    expect(at(-1.5)).toBe(15)

    // The seven worst days the entry measured. Under the old clip all seven read 0.
    const worst = [-1.63, -1.9, -2.2, -2.6, -3.1, -3.6, -4.37].map(at)

    // Non-increasing, not strictly decreasing. The 20-point band separates SIX of these seven —
    // that is the number the width was chosen on — so one adjacent pair ties after rounding, and
    // asserting a strict drop on every pair pins float noise rather than the design. A
    // mathematically identical rewrite of the tail moved which pair ties; the contract did not.
    for (let i = 1; i < worst.length; i++) {
      expect(worst[i], `a worse day scored HIGHER: ${worst.join(',')}`)
        .toBeLessThanOrEqual(worst[i - 1])
    }
    expect(new Set(worst).size, `expected 6 of 7 separated, got ${worst.join(',')}`)
      .toBeGreaterThanOrEqual(6)
    // The part that is absolute: nothing lands on the rail any more.
    expect(Math.min(...worst), `something still railed at 0: ${worst.join(',')}`).toBeGreaterThan(0)
  })

  // #3778: the upper half is squeezed into 75–100, so +1.5σ scores 95 (it was 90).
  it('scores 95 at +1.5σ and keeps rising beyond it, instead of railing', () => {
    const at = (z: number) => computeReadinessComposite({
      rhrZ: -z, hrvZ: z, tempZ: 0, sleepBalanceZ: z,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: FULL_HISTORY,
    })
    const edge = at(1.5)
    expect(edge.contributors.restingHeartRate.score).toBe(95)
    expect(edge.contributors.hrvBalance.score).toBe(95)
    expect(edge.contributors.sleepBalance.score).toBe(95)

    // The point of the change: past the old rail, worse/better days remain distinguishable.
    const scores = [1.6, 2.0, 2.6, 3.4, 4.4].map(z => at(z).contributors.hrvBalance.score)
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i], `z grew but the score did not: ${scores.join(',')}`)
        .toBeGreaterThan(scores[i - 1])
    }
    // Under the old hard clip every one of these was exactly 100.
    expect(new Set(scores).size).toBe(scores.length)
  })

  // **TN-60 makes 100 unreachable, and that is the cost of the change rather than a bug.** A
  // saturating curve and a reachable ceiling are mutually exclusive: the ceiling IS the rail. A
  // 1.5σ-on-everything day now reads ~96 rather than 100, because the z-driven contributors carry
  // about two thirds of the weight and each tops out at 90 there. Milder than the ~86 the 2026-07-22
  // note called a defect, and reversible with one constant (TAIL_BAND_POINTS). It read 95 while the
  // check-in held 0.10 at 100; #2224 renormalised the other eight over that share. It read 94 until
  // #2359, which stopped the temperature contributor compressing its good end: a temperature at
  // baseline is 100, so this day gains the two points that contributor had been losing.
  // #3778: the three centred contributors read 95 at +1.5σ instead of 90, so this day is 98.
  it('puts a genuinely perfect day just under the ceiling rather than on it', () => {
    const r = computeReadinessComposite({
      rhrZ: -1.5, hrvZ: 1.5, tempZ: 0, sleepBalanceZ: 1.5,
      previousNightScore: 100, activityBalanceScore: 100,
      recoveryIndexHours: 6,
      nHistory: FULL_HISTORY,
    })
    expect(r.score).toBe(98)
  })

  it('still rewards a day better than 1.5σ on every axis — the ceiling is approached, not hit', () => {
    const at = (z: number) => computeReadinessComposite({
      rhrZ: -z, hrvZ: z, tempZ: 0, sleepBalanceZ: z,
      previousNightScore: 100, activityBalanceScore: 100,
      recoveryIndexHours: 6,
      nHistory: FULL_HISTORY,
    }).score!
    expect(at(3)).toBeGreaterThan(at(1.5))
    expect(at(3)).toBeLessThan(100)
  })

  // #2224. The owner's requirement is that readiness is settled on first open. The morning check-in
  // is answered after that, so a check-in contributor is a number that moves once he has read it.
  describe('the morning check-in is not a readiness input (#2224)', () => {
    it('has no weight and produces no contributor', () => {
      expect(Object.keys(READINESS_WEIGHTS)).not.toContain('checkin')
      const r = computeReadinessComposite({
        rhrZ: null, hrvZ: null, tempZ: null, sleepBalanceZ: null,
        previousNightScore: 70, activityBalanceScore: 55,
        nHistory: FULL_HISTORY,
      })
      expect(Object.keys(r.contributors).sort()).toEqual(Object.keys(READINESS_WEIGHTS).sort())
    })

    it('renormalises the others over the 0.90 they held, keeping every ratio between them', () => {
      const total = Object.values(READINESS_WEIGHTS).reduce((a, b) => a + b, 0)
      expect(total).toBeCloseTo(1, 12)
      // The pre-#2224 weights, which summed to 0.90 without the check-in. Since #3358 the activity
      // input carries what `prevDayActivity` (0.09) and it (0.06) held between them.
      const before = {
        restingHeartRate: 0.15, previousNight: 0.16, hrvBalance: 0.15, temperature: 0.10,
        sleepBalance: 0.10, recoveryIndex: 0.09, activityBalance: 0.09 + 0.06,
      }
      expect(Object.keys(READINESS_WEIGHTS).sort()).toEqual(Object.keys(before).sort())
      for (const [key, w] of Object.entries(before)) {
        expect(READINESS_WEIGHTS[key as keyof typeof READINESS_WEIGHTS], key).toBeCloseTo(w / 0.9, 12)
      }
    })

    it('an all-neutral day maps to exactly 61', () => {
      // #4260: two inputs at baseline score what their fallbacks do; with none there is no score.
      // One of the invariants the 2026-08-18 range review found the composite genuinely holds — moved
      // from 50 to 61 by #3778, whose three centred contributors fall back to 75.
      const r = computeReadinessComposite({
        rhrZ: 0, hrvZ: 0, tempZ: null, sleepBalanceZ: null,
        previousNightScore: null, activityBalanceScore: null,
        nHistory: FULL_HISTORY,
      })
      expect(r.score).toBe(61)
    })
  })

  describe('recovery-index contributor (calibrated curve, was dead NEUTRAL)', () => {
    const base = {
      rhrZ: null, hrvZ: null, tempZ: null, sleepBalanceZ: null,
      previousNightScore: null, activityBalanceScore: null,
      nHistory: 0,
    }
    // Anchor moved 6 h → 5 h on 2026-08-18 (Q-500), fitted against Oura's own recovery_index
    // contributor over the 15 pre-re-key nights where both exist. The property under test is
    // unchanged — linear, a true 100 at the optimum, 0 at 0 h, clamped above — so only the
    // anchor-dependent literals move: the midpoint is now 2.5 h rather than 3 h.
    it('maps hours → 0-100 linearly, 100 at the ≥5h optimal, provisional', () => {
      expect(computeReadinessComposite({ ...base, recoveryIndexHours: 5 }).contributors.recoveryIndex).toEqual({ score: 100, provisional: true, input: 5, gap: null })
      expect(computeReadinessComposite({ ...base, recoveryIndexHours: 2.5 }).contributors.recoveryIndex).toEqual({ score: 50, provisional: true, input: 2.5, gap: null })
      expect(computeReadinessComposite({ ...base, recoveryIndexHours: 0 }).contributors.recoveryIndex).toEqual({ score: 0, provisional: true, input: 0, gap: null })
      expect(computeReadinessComposite({ ...base, recoveryIndexHours: 9 }).contributors.recoveryIndex.score).toBe(100) // clamped
    })
    it('is neutral (never fabricated) when there is no overnight HR series', () => {
      expect(computeReadinessComposite({ ...base, recoveryIndexHours: null }).contributors.recoveryIndex).toEqual({ score: 50, provisional: true, input: null, gap: 'no_input' })
      expect(computeReadinessComposite(base).contributors.recoveryIndex).toEqual({ score: 50, provisional: true, input: null, gap: 'no_input' }) // omitted
    })
    it('a good recovery index lifts the composite above the former frozen 50', () => {
      // recovery-index is 10% of the weight; 6h → 100 lifts an otherwise-neutral composite by ~5 pts.
      const good = computeReadinessComposite({ ...base, rhrZ: 0, hrvZ: 0, recoveryIndexHours: 6 })
      expect(good.score).toBeGreaterThan(50)
    })
  })
})

// #2359 — "closer is better" means a temperature exactly at baseline is the best score, 100. The
// TN-60 tail compression squashed every raw score above 80 toward 100 without reaching it, and the
// closer-better curve puts "at baseline" at raw 100, so a perfectly normal temperature scored 90 and
// cost readiness about a point on every normal day. The good end of a closer-better curve is a single
// point that cannot be exceeded, so there is no rail there to compress; the bad end keeps the shape.
describe('the temperature contributor scores 100 at baseline (#2359)', () => {
  const temp = (tempZ: number | null) => computeReadinessComposite({
    rhrZ: 0, hrvZ: 0, tempZ, sleepBalanceZ: 0,
    previousNightScore: 80, activityBalanceScore: 80,
    recoveryIndexHours: 5,
    nHistory: FULL_HISTORY,
  }).contributors.temperature.score

  it('a temperature exactly at baseline scores 100, not 90', () => {
    expect(temp(0)).toBe(100)
  })

  it('is symmetric: warm and cool by the same amount score the same', () => {
    for (const z of [0.1, 0.3, 0.9, 1.5, 2.5]) expect(temp(z), `z=${z}`).toBe(temp(-z))
  })

  it('falls as the deviation grows, from the top', () => {
    const scores = [0, 0.05, 0.1, 0.2, 0.3].map(temp)
    for (let i = 1; i < scores.length; i++) expect(scores[i], `step ${i}`).toBeLessThan(scores[i - 1])
  })

  it('is unchanged from 0.3σ out, where the old curve was already below its knee', () => {
    // Raw 80 and under never touched the compression, so these are the numbers the model gave before.
    expect([0.3, 0.6, 1].map(temp)).toEqual([80, 60, 33])
  })

  it('still compresses the BAD end, so extreme deviations keep their order instead of railing at 0', () => {
    const far = [1.5, 2, 2.5, 3].map(temp)
    expect(far[0]).toBe(10)
    for (let i = 1; i < far.length; i++) expect(far[i]).toBeLessThanOrEqual(far[i - 1])
    expect(far[0]).toBeGreaterThan(far[far.length - 1])
    // Compressed, not clipped: well past 3σ a real score is still above zero.
    expect(temp(3)).toBeGreaterThan(0)
  })

  it('leaves the other contributors\' curves alone: hrv at +1.5σ is still 95 (90 before #3778)', () => {
    const r = computeReadinessComposite({
      rhrZ: 0, hrvZ: 1.5, tempZ: 0, sleepBalanceZ: 0,
      previousNightScore: 80, activityBalanceScore: 80,
      recoveryIndexHours: 5,
      nHistory: FULL_HISTORY,
    })
    expect(r.contributors.hrvBalance.score).toBe(95)
  })

  it('a normal temperature lifts readiness by about the weight it carries, about a point', () => {
    const withTemp = (tempZ: number) => computeReadinessComposite({
      rhrZ: 0, hrvZ: 0, tempZ, sleepBalanceZ: 0,
      previousNightScore: 80, activityBalanceScore: 80,
      recoveryIndexHours: 5,
      nHistory: FULL_HISTORY,
    }).score
    // 0.10 / 0.90 of the 10 points the contributor gained, rounded: one point, not zero and not ten.
    expect(withTemp(0)! - withTemp(0.3)!).toBeGreaterThanOrEqual(2)
    expect(withTemp(0)! - withTemp(0.3)!).toBeLessThanOrEqual(3)
  })
})
