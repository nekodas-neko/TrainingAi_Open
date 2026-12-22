import { describe, expect, it } from 'vitest'
import { deloadBannerMessage, deloadReasons, type DeloadReasonInput } from '../deload-reasons'

const rec = (over: Partial<DeloadReasonInput>): DeloadReasonInput =>
  ({ deloadOrRestRecommended: true, deloadStrength: 'soft', ...over }) as DeloadReasonInput

describe('deload copy counts (#4591)', () => {
  it('says "1 session" and "2 sessions" in a row', () => {
    expect(deloadBannerMessage(rec({ consecutiveTrainingDays: 1 }))).toMatch(/^1 session in a row/)
    expect(deloadBannerMessage(rec({ consecutiveTrainingDays: 2 }))).toMatch(/^2 sessions in a row/)
  })
  it('says "1 rest day" and "2 rest days"', () => {
    expect(deloadBannerMessage(rec({ streakBroken: true, consecutiveRestDays: 1 }))).toMatch(/^1 rest day —/)
    expect(deloadBannerMessage(rec({ streakBroken: true, consecutiveRestDays: 2 }))).toMatch(/^2 rest days —/)
  })
  it('says "1 night" and "2 nights" of history for the temperature alert', () => {
    const text = (n: number) =>
      deloadReasons(rec({
        temperatureAlert: true,
        signals: { temperatureDeviation: 0.8, temperatureAlertThresholdC: 0.5, temperatureBaselineDays: n },
      }))[0].text
    expect(text(1)).toContain('based on 1 night of history')
    expect(text(2)).toContain('based on 2 nights of history')
  })
})
