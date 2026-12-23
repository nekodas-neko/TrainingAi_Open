// #5019: every weekly or monthly mean says how many days it came from.
import { describe, it, expect } from 'vitest'
import { meanRecords } from '../group'

describe('means and their day counts', () => {
  it('counts each figure apart', () => {
    const days = [
      { date: '2025-03-03', sleep_hours: 7, hrv_ms: 50 },
      { date: '2025-03-04', sleep_hours: null, hrv_ms: 60 },
      { date: '2025-03-05', sleep_hours: null, hrv_ms: null },
    ]
    expect(meanRecords(days, 'month', ['sleep_hours', 'hrv_ms'])).toEqual([
      { period_start: '2025-03-01', days_recorded: 3, sleep_hours: 7, hrv_ms: 55, days_in_mean: { sleep_hours: 1, hrv_ms: 2 } },
    ])
  })
})
