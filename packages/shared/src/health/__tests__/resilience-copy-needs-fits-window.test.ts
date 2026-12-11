import { describe, expect, it } from 'vitest'
import { resilienceShortfallLine } from '../resilience-copy'

const coverage = (over: Partial<Parameters<typeof resilienceShortfallLine>[0]> = {}) => ({
  daysSeen: 7, daysMeetingCoverageGate: 2,
  coverageGateMinutes: 240, minValidDays: 5, modelWindowDays: 14,
  ...over,
})

describe('"the model needs K of W" only appears when K fits inside W', () => {
  it('drops the clause when K is larger than W (placeholder constants read "5 of 2")', () => {
    expect(resilienceShortfallLine(coverage({ minValidDays: 5, modelWindowDays: 2 })))
      .toBe('2 of the last 7 days had enough daytime coverage.')
  })

  it('keeps the clause when K equals W', () => {
    expect(resilienceShortfallLine(coverage({ minValidDays: 14, modelWindowDays: 14 })))
      .toBe('2 of the last 7 days had enough daytime coverage; the model needs 14 of 14.')
  })
})
