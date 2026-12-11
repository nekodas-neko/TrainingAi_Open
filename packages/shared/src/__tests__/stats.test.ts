import { describe, it, expect } from 'vitest'
import { clamp, interp, iqrBand, lowerMedian, mean, median, quantile, roundTo } from '@trainingai/shared/stats'

describe('median', () => {
  it('averages the two middle values on an even count', () => {
    expect(median([2000, 2100, 2200, 2600])).toBe(2150)
  })

  it('takes the middle value on an odd count', () => {
    expect(median([2100, 2000, 2600])).toBe(2100)
  })

  it('does not require sorted input and does not mutate it', () => {
    const input = [5, 1, 4, 2, 3]
    expect(median(input)).toBe(3)
    expect(input).toEqual([5, 1, 4, 2, 3])
  })

  // The defect LA-148 consolidated away: `health/hr-smoothing.ts` returned the UPPER of the two
  // middles, which biases every even-count window upward — on the live-HR path that is a beat the
  // ring never measured being shown as the reading.
  it('is the midpoint on an even count, not the upper middle', () => {
    expect(median([80, 82])).toBe(81)
    expect(median([66, 68])).toBe(67)
  })

  // The other half of that defect. A 0 bpm is a plausible-looking value, so an empty list
  // answering 0 turns "no measurement" into "a measurement of zero".
  it('returns null for empty rather than 0', () => {
    expect(median([])).toBe(null)
  })

  it('handles a single value', () => {
    expect(median([42])).toBe(42)
  })
})

describe('quantile', () => {
  it('interpolates linearly between neighbours', () => {
    // n=4 → idx = 3*0.25 = 0.75, between 10 and 20 → 17.5
    expect(quantile([10, 20, 30, 40], 0.25)).toBe(17.5)
  })

  it('agrees with median at q=0.5', () => {
    for (const xs of [[1, 2, 3], [1, 2, 3, 4], [5], [9, 1, 7, 3, 8]]) {
      expect(quantile(xs, 0.5)).toBe(median(xs))
    }
  })

  it('returns the bounds at q=0 and q=1', () => {
    expect(quantile([30, 10, 20], 0)).toBe(10)
    expect(quantile([30, 10, 20], 1)).toBe(30)
  })

  it('returns null for empty', () => {
    expect(quantile([], 0.5)).toBe(null)
  })
})

/**
 * `lowerMedian` is `torch.median`'s definition, kept as a named concept rather than as three
 * private copies (LA-151). Two of its callers port an external model whose goldens pin the lower
 * middle; the third is a diagnostic console that must report a value the device actually produced.
 */
describe('lowerMedian', () => {
  it('takes the LOWER of the two middles on an even count, where median averages them', () => {
    expect(lowerMedian([1, 2, 3, 4])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
  })

  it('agrees with median on an odd count, which is why an odd fixture cannot tell them apart', () => {
    for (const xs of [[1, 2, 3], [5], [9, 1, 7, 3, 8]]) {
      expect(lowerMedian(xs)).toBe(median(xs))
    }
  })

  it('returns an element of the input, never a value between two', () => {
    // The property the step-counter console depends on: averaging [1, 2, 3, 4] into 2.5 Hz would
    // report a stride frequency the ring never decoded.
    const xs = [2.0, 1.0, 4.0, 3.0]
    expect(xs).toContain(lowerMedian(xs))
  })

  it('sorts before indexing rather than trusting input order', () => {
    expect(lowerMedian([4, 1, 3, 2])).toBe(2)
  })

  it('returns null for empty — the callers that need NaN convert it themselves', () => {
    expect(lowerMedian([])).toBe(null)
  })
})

describe('iqrBand', () => {
  it('widens the interquartile range by the multiplier on each side', () => {
    // p25 = 2, p75 = 4, IQR = 2.
    expect(iqrBand([1, 2, 3, 4, 5], 1)).toEqual({ median: 3, low: 0, high: 6 })
    expect(iqrBand([1, 2, 3, 4, 5], 0.5)).toEqual({ median: 3, low: 1, high: 5 })
  })

  it('collapses to the median when every value is equal', () => {
    expect(iqrBand([7, 7, 7], 1)).toEqual({ median: 7, low: 7, high: 7 })
  })

  it('returns null for empty rather than a band at zero', () => {
    expect(iqrBand([], 1)).toBe(null)
  })
})

describe('roundTo', () => {
  it('rounds to the given decimal places like Math.round(n * 10^p) / 10^p', () => {
    expect(roundTo(1.25, 1)).toBe(Math.round(1.25 * 10) / 10)
    expect(roundTo(2.345, 2)).toBe(Math.round(2.345 * 100) / 100)
    expect(roundTo(0.12345, 3)).toBe(0.123)
    expect(roundTo(-0.04, 1)).toBe(Math.round(-0.04 * 10) / 10)
    expect(roundTo(7.5, 0)).toBe(8)
  })

  it('passes non-finite values through as the inline form did', () => {
    expect(roundTo(Number.NaN, 1)).toBeNaN()
    expect(roundTo(Infinity, 2)).toBe(Infinity)
  })
})

describe('clamp', () => {
  it('bounds a value to lo..hi', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-3, 0, 10)).toBe(0)
    expect(clamp(42, 0, 10)).toBe(10)
  })

  it('keeps NaN as NaN, as Math.max/Math.min do', () => {
    expect(clamp(Number.NaN, 0, 100)).toBeNaN()
  })
})

describe('mean', () => {
  it('averages, and returns null — not 0 or NaN — for an empty list', () => {
    expect(mean([2, 4, 9])).toBe(5)
    expect(mean([])).toBeNull()
  })
})

describe('interp', () => {
  const pts = [[0, 0], [10, 100], [20, 100], [30, 50]] as const
  it('interpolates between anchors and clamps to the end values outside them', () => {
    expect(interp(5, pts)).toBe(50)
    expect(interp(25, pts)).toBe(75)
    expect(interp(-3, pts)).toBe(0)
    expect(interp(99, pts)).toBe(50)
  })
})
