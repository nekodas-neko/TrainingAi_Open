import { describe, expect, it } from 'vitest'
import { dailyProteinG } from '../daily-protein'

describe('dailyProteinG (#4328)', () => {
  it('prefers logged food over an imported body_metrics figure', () => {
    expect(dailyProteinG(120.44, 90)).toBe(120.4)
  })
  it('falls back to body_metrics on a day with no food logged', () => {
    expect(dailyProteinG(undefined, 90)).toBe(90)
    expect(dailyProteinG(null, undefined)).toBeNull()
  })
  it('a logged day with no protein is 0, not the import', () => {
    expect(dailyProteinG(0, 90)).toBe(0)
  })
})
