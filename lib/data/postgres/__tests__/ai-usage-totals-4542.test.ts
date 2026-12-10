// #4542: how the readout's grand totals are summed from its sections, on made-up sections (no database).
import { describe, it, expect } from 'vitest'
import { sumSectionTotals } from '../ai-usage-totals'

describe('sumSectionTotals (#4542)', () => {
  const sections = [
    { calls: 3, errors: 1, stoppedCalls: 2, totalTokens: 300, stoppedTotalTokens: 58 },
    { calls: 0, errors: 0, stoppedCalls: 1, totalTokens: 0, stoppedTotalTokens: 5 },
  ]

  it('counts stopped calls and stopped tokens in the grand totals', () => {
    expect(sumSectionTotals(sections)).toEqual({ totalCalls: 6, totalErrors: 1, totalStoppedCalls: 3, totalTokens: 363 })
  })

  it('is all zeros for no sections', () => {
    expect(sumSectionTotals([])).toEqual({ totalCalls: 0, totalErrors: 0, totalStoppedCalls: 0, totalTokens: 0 })
  })
})
